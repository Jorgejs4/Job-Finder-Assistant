import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AiUnavailable, InvalidAiResponse, QuotaExhausted } from "./errors";

export type CallFn = (input: { key: string; model: string; prompt: string; schema: unknown }) => Promise<string>;
export type Generate = <T>(prompt: string, schema: z.ZodType<T>) => Promise<T>;

const TIMEOUT_MS = 60_000;

export const callGemini: CallFn = async ({ key, model, prompt, schema }) => {
  const response = await new GoogleGenAI({ apiKey: key }).models.generateContent({
    model,
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseJsonSchema: schema,
      temperature: 0.2,
      httpOptions: { timeout: TIMEOUT_MS },
    },
  });
  return response.text ?? "";
};

function parse<T>(raw: string, schema: z.ZodType<T>): T | undefined {
  try {
    const result = schema.safeParse(JSON.parse(raw));
    return result.success ? result.data : undefined;
  } catch {
    return undefined;
  }
}

export function createGenerate({ keys, model, call }: { keys: string[]; model: string; call: CallFn }): Generate {
  return async (prompt, schema) => {
    if (!keys.length) throw new AiUnavailable("Falta configurar la clave de Gemini en el servidor.");
    const jsonSchema = z.toJSONSchema(schema);
    let keyIndex = 0;
    let invalid = 0;
    while (keyIndex < keys.length) {
      let raw: string;
      try {
        raw = await call({ key: keys[keyIndex], model, prompt, schema: jsonSchema });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 429) { keyIndex += 1; continue; }
        // El error original puede contener la clave o el prompt: no se propaga.
        console.error("[cv-studio] Gemini falló", { status: status ?? "desconocido" });
        throw new AiUnavailable();
      }
      const value = parse(raw, schema);
      if (value !== undefined) return value;
      if (++invalid > 1) throw new InvalidAiResponse();
    }
    throw new QuotaExhausted();
  };
}

export function serverGenerate(): Generate {
  const keys = [process.env.GEMINI_API_KEY, ...(process.env.GEMINI_API_KEYS ?? "").split(",")]
    .map((k) => k?.trim() ?? "").filter(Boolean);
  return createGenerate({
    keys: [...new Set(keys)],
    model: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
    call: callGemini,
  });
}

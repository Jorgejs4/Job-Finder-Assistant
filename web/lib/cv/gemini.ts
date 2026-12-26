import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { AiUnavailable, InvalidAiResponse, QuotaExhausted } from "./errors";

export type CallFn = (input: { key: string; model: string; prompt: string; schema: unknown }) => Promise<string>;
export type Generate = <T>(prompt: string, schema: z.ZodType<T>) => Promise<T>;

const TIMEOUT_MS = 60_000;
/** Las rutas se cortan a los 300 s: pasado este tiempo no se empieza otro intento. */
const RETRY_WINDOW_MS = 150_000;
const TRANSIENT = new Set([408, 500, 502, 503, 504]);
/** Esperas ante un fallo pasajero: tres intentos con el modelo principal y dos con el de reserva. */
const RETRIES = [
  { wait: 2_000, fallback: false },
  { wait: 5_000, fallback: false },
  { wait: 0, fallback: true },
  { wait: 5_000, fallback: true },
];
const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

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

type Options = {
  keys: string[];
  model: string;
  fallbackModel?: string;
  call: CallFn;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export function createGenerate({ keys, model, fallbackModel = model, call, sleep = realSleep, now = Date.now }: Options): Generate {
  return async (prompt, schema) => {
    if (!keys.length) throw new AiUnavailable("Falta configurar la clave de Gemini en el servidor.");
    const jsonSchema = z.toJSONSchema(schema);
    let keyIndex = 0;
    let invalid = 0;
    let retry = 0;
    let currentModel = model;
    const start = now();
    while (keyIndex < keys.length) {
      let raw: string;
      try {
        raw = await call({ key: keys[keyIndex], model: currentModel, prompt, schema: jsonSchema });
      } catch (error) {
        const status = (error as { status?: number }).status;
        if (status === 429) { keyIndex += 1; continue; }
        // El error original puede contener la clave o el prompt: no se propaga.
        console.error("[cv-studio] Gemini falló", { status: status ?? "desconocido", model: currentModel });
        // Sin código de estado es un corte de red o un tiempo de espera agotado.
        if (status !== undefined && !TRANSIENT.has(status)) throw new AiUnavailable();
        const next = RETRIES[retry++];
        if (!next || now() - start >= RETRY_WINDOW_MS) {
          throw new AiUnavailable("Gemini está saturado ahora mismo. Prueba de nuevo en unos minutos.");
        }
        if (next.fallback) currentModel = fallbackModel;
        if (next.wait) await sleep(next.wait);
        continue;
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
    fallbackModel: process.env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.1-flash-lite",
    call: callGemini,
  });
}

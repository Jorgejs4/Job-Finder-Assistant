import { UnreadableCv } from "./errors";

export type CvExtension = "pdf" | "docx" | "txt";

export async function extractText(bytes: Uint8Array, ext: CvExtension): Promise<string> {
  let text = "";
  try {
    if (ext === "pdf") {
      const { extractText: readPdf, getDocumentProxy } = await import("unpdf");
      // unpdf se queda con el búfer que recibe; se le pasa una copia.
      text = (await readPdf(await getDocumentProxy(bytes.slice()), { mergePages: true })).text;
    } else if (ext === "docx") {
      const { default: mammoth } = await import("mammoth");
      text = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } else {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    }
  } catch {
    throw new UnreadableCv();
  }
  if (text.trim().length < 50) throw new UnreadableCv();
  return text.trim();
}

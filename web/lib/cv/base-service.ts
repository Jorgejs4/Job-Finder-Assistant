import { randomUUID } from "node:crypto";
import { withAiQuota } from "./access";
import { withIds } from "./assemble";
import { baseText, unsupportedNumbers } from "./claims";
import { InvalidAiResponse, StudioError } from "./errors";
import { extractText, type CvExtension } from "./extract";
import type { Generate } from "./gemini";
import { extractPrompt } from "./prompts";
import type { BaseRow, StudioRepo } from "./repository";
import { baseCvSchema, extractedCvSchema, type Claim } from "./types";

export const MAX_CV_BYTES = 4 * 1024 * 1024;
export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;
const MIME: Record<CvExtension, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
};

type Upload = { name: string; bytes: Uint8Array; storedPath?: string };

/** Lee un CV, lo convierte en datos y lo guarda como borrador. No toca el confirmado. */
export async function importCv(repo: StudioRepo, generate: Generate, file: Upload, limit: number): Promise<{ draft: BaseRow; warnings: Claim[] }> {
  const ext = file.name.split(".").pop()?.toLowerCase() as CvExtension;
  if (!Object.hasOwn(MIME, ext)) throw new StudioError("Usa un archivo PDF, DOCX o TXT.", 400, "file_type");
  if (file.bytes.byteLength > MAX_CV_BYTES) throw new StudioError("El archivo supera los 4 MB.", 413, "file_too_large");
  const text = await extractText(file.bytes, ext);
  const content = await withAiQuota(repo, "extract", limit, async () => {
    const parsed = baseCvSchema.safeParse(withIds(await generate(extractPrompt(text), extractedCvSchema)));
    if (!parsed.success) throw new InvalidAiResponse();
    return parsed.data;
  });
  const source_path = file.storedPath ?? await repo.upload(`${randomUUID()}.${ext}`, file.bytes, MIME[ext]);
  const photo_path = await currentPhoto(repo);
  const draft = await repo.saveDraft({ content, source_path, photo_path });
  return { draft, warnings: unsupportedNumbers(baseText(content), text, "base") };
}

/** Convierte el CV que el usuario ya había subido antes de existir el Estudio. */
export async function importStoredCv(repo: StudioRepo, generate: Generate, limit: number) {
  const path = await repo.getProfileCvPath();
  if (!path) throw new StudioError("No tienes ningún CV subido.", 404, "not_found");
  return importCv(repo, generate, { name: path, bytes: await repo.download(path), storedPath: path }, limit);
}

async function currentPhoto(repo: StudioRepo) {
  return (await repo.getBase("draft") ?? await repo.getBase("confirmed"))?.photo_path ?? null;
}

export async function saveDraft(repo: StudioRepo, content: unknown): Promise<BaseRow> {
  const parsed = baseCvSchema.safeParse(content);
  if (!parsed.success) throw new StudioError("Revisa el CV: falta el nombre, un puesto, un título o hay un texto demasiado largo.", 400, "invalid_cv");
  const previous = await repo.getBase("draft") ?? await repo.getBase("confirmed");
  return repo.saveDraft({
    content: parsed.data,
    source_path: previous?.source_path ?? null,
    photo_path: previous?.photo_path ?? null,
    confirmed_facts: previous?.confirmed_facts ?? [],
  });
}

export async function confirmBase(repo: StudioRepo): Promise<BaseRow> {
  const draft = await repo.getBase("draft");
  if (!draft) throw new StudioError("No hay cambios que confirmar.", 404, "not_found");
  return repo.confirmBase(draft.id);
}

export function imageType(bytes: Uint8Array): "png" | "jpg" | null {
  if ([0x89, 0x50, 0x4e, 0x47].every((b, i) => bytes[i] === b)) return "png";
  if ([0xff, 0xd8, 0xff].every((b, i) => bytes[i] === b)) return "jpg";
  return null;
}

/** Cambia la foto del borrador y del CV confirmado. `null` la quita. */
export async function setPhoto(repo: StudioRepo, bytes: Uint8Array | null): Promise<void> {
  const rows = [await repo.getBase("draft"), await repo.getBase("confirmed")].filter((r) => r !== null);
  if (!rows.length) throw new StudioError("Crea primero tu CV.", 409, "base_cv_required");
  let photo_path: string | null = null;
  if (bytes) {
    if (bytes.byteLength > MAX_PHOTO_BYTES) throw new StudioError("La foto supera los 2 MB.", 413, "file_too_large");
    const type = imageType(bytes);
    if (!type) throw new StudioError("Usa una foto PNG o JPEG.", 400, "file_type");
    photo_path = await repo.upload(`${randomUUID()}.${type}`, bytes, type === "png" ? "image/png" : "image/jpeg");
  }
  for (const row of rows) await repo.updateBase(row.id, { photo_path });
}

import { withAiQuota } from "./access";
import type { Generate } from "./gemini";
import { summaryPrompt } from "./prompts";
import type { StudioRepo } from "./repository";
import { MIN_OFFER_TEXT, offerTextFor, requireJob } from "./service";
import { summarySchema } from "./types";

/** Resumen de las ofertas analizadas antes de que el análisis lo trajera; se guarda y no se vuelve a pedir. */
export async function summarizeOffer(repo: StudioRepo, generate: Generate, jobId: string, limit: number): Promise<string> {
  const job = await requireJob(repo, jobId);
  const saved = (await repo.getAnalysis(jobId)).summary;
  if (typeof saved === "string" && saved) return saved;
  const offer = offerTextFor(job, await repo.listDocs(jobId));
  if (offer.length < MIN_OFFER_TEXT) return "";
  // Solo hasta la mitad del límite diario: el resto queda para el CV y las cartas.
  const summary = (await withAiQuota(repo, "summary", Math.floor(limit / 2), () => generate(summaryPrompt(offer), summarySchema))).summary.trim();
  await repo.saveAnalysis(jobId, { summary });
  return summary;
}

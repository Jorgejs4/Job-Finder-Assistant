import { withAiQuota } from "./access";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { interviewPrompt } from "./prompts";
import type { StudioRepo } from "./repository";
import { MIN_OFFER_TEXT, offerData, offerTextFor, requireBase, requireJob } from "./service";
import { interviewSchema, type InterviewPrep } from "./types";

/** Crea las preguntas de entrevista de una oferta a partir de tu CV y las guarda con su análisis. */
export async function prepareInterview(repo: StudioRepo, generate: Generate, jobId: string, limit: number): Promise<InterviewPrep> {
  const job = await requireJob(repo, jobId);
  const base = await requireBase(repo);
  const offer = offerTextFor(job, await repo.listDocs(jobId));
  if (offer.length < MIN_OFFER_TEXT) throw new StudioError("La oferta tiene muy poco texto. Abre «Crear CV» en esta oferta, pega allí su descripción completa, crea el documento y vuelve aquí.", 422, "offer_text_required");
  const prep = await withAiQuota(repo, "interview", limit, () => generate(interviewPrompt(offerData(base, job, offer)), interviewSchema));
  await repo.saveInterview(jobId, prep);
  return prep;
}

import { withAiQuota } from "./access";
import type { Generate } from "./gemini";
import { interviewPrompt } from "./prompts";
import type { StudioRepo } from "./repository";
import { offerData, requireBase, requireJob, requireOfferText } from "./service";
import { interviewSchema, type InterviewPrep } from "./types";

/** Crea las preguntas de entrevista de una oferta a partir de tu CV y las guarda con su análisis. */
export async function prepareInterview(repo: StudioRepo, generate: Generate, jobId: string, limit: number): Promise<InterviewPrep> {
  const job = await requireJob(repo, jobId);
  const base = await requireBase(repo);
  const offer = requireOfferText(job, await repo.listDocs(jobId));
  const prep = await withAiQuota(repo, "interview", limit, () => generate(interviewPrompt(offerData(base, job, offer)), interviewSchema));
  await repo.saveAnalysis(jobId, { interview_prep: prep });
  return prep;
}

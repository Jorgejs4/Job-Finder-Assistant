import { withAiQuota } from "./access";
import { findLetterClaims } from "./claims";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { practicePrompt } from "./prompts";
import type { StudioRepo } from "./repository";
import { offerData, requireBase, requireJob, requireOfferText } from "./service";
import { feedbackSchema, type Claim, type Feedback } from "./types";

export type CheckedFeedback = Feedback & { claims: Claim[] };

const text = (value: unknown, min: number, max: number) =>
  typeof value === "string" && value.trim().length >= min && value.trim().length <= max ? value.trim() : null;

/** Corrige una respuesta de la entrevista simulada. No se guarda: es solo práctica. */
export async function gradeAnswer(repo: StudioRepo, generate: Generate, jobId: string, body: { question?: unknown; answer?: unknown }, limit: number): Promise<CheckedFeedback> {
  const question = text(body.question, 5, 600), answer = text(body.answer, 2, 3000);
  if (!question || !answer) throw new StudioError("Escribe tu respuesta (hasta 3000 caracteres).", 400, "bad_request");
  const job = await requireJob(repo, jobId);
  const base = await requireBase(repo);
  const offer = requireOfferText(job, await repo.listDocs(jobId));
  const feedback = await withAiQuota(repo, "interview", limit, () => generate(practicePrompt(offerData(base, job, offer), question, answer), feedbackSchema));
  const claims = findLetterClaims({ paragraphs: [feedback.better] }, base.content, base.confirmed_facts.map((f) => f.value), job.tech, `${job.title}\n${job.company}\n${offer}`);
  return { ...feedback, claims };
}

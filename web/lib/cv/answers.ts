import { z } from "zod";
import { withAiQuota } from "./access";
import { findLetterClaims } from "./claims";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { answersPrompt, USUAL_QUESTIONS } from "./prompts";
import type { BaseRow, DocRow, StudioJob, StudioRepo } from "./repository";
import { offerData, offerTextFor, requireBase, requireJob, requireOfferText } from "./service";
import { answersSchema, type Claim, type FormAnswers } from "./types";

type Answer = FormAnswers["answers"][number];
export type CheckedAnswer = Answer & { claims: Claim[] };

const MAX_ANSWERS = 15;
const key = (question: string) => question.trim().replace(/\s+/g, " ").toLowerCase();
const usual = new Set(USUAL_QUESTIONS.map(key));
/** Gemini tiene que devolver tantas respuestas como preguntas se le hacen. */
const exactly = (count: number) => z.object({ answers: answersSchema.shape.answers.length(count) });

async function savedAnswers(repo: StudioRepo, jobId: string): Promise<Answer[]> {
  const saved = answersSchema.safeParse((await repo.getAnalysis(jobId)).form_answers);
  return saved.success ? saved.data.answers : [];
}

/** Los avisos se calculan al devolver: así siguen a tu CV aunque lo cambies después. */
function checked(answers: Answer[], base: BaseRow | null, job: StudioJob, docs: DocRow[]): CheckedAnswer[] {
  const facts = base?.confirmed_facts.map((f) => f.value) ?? [];
  const offer = `${job.title}\n${job.company}\n${offerTextFor(job, docs)}`;
  return answers.map((item) => ({ ...item, claims: base ? findLetterClaims({ paragraphs: [item.answer] }, base.content, facts, job.tech, offer) : [] }));
}

export async function listAnswers(repo: StudioRepo, jobId: string): Promise<CheckedAnswer[]> {
  const job = await requireJob(repo, jobId);
  const answers = await savedAnswers(repo, jobId);
  if (!answers.length) return [];
  return checked(answers, await repo.getBase("confirmed"), job, await repo.listDocs(jobId));
}

/** Sin `question` crea las respuestas habituales; con ella, solo esa. Devuelve todas las guardadas. */
export async function prepareAnswers(repo: StudioRepo, generate: Generate, jobId: string, limit: number, question?: unknown): Promise<CheckedAnswer[]> {
  let asked: string | undefined;
  if (question !== undefined) {
    asked = typeof question === "string" ? question.trim() : "";
    if (asked.length < 5 || asked.length > 500) throw new StudioError("Escribe la pregunta entre 5 y 500 caracteres.", 400, "bad_request");
  }
  const job = await requireJob(repo, jobId);
  const base = await requireBase(repo);
  const docs = await repo.listDocs(jobId);
  const offer = requireOfferText(job, docs);
  const { answers } = await withAiQuota(repo, "answers", limit, () =>
    generate(answersPrompt(offerData(base, job, offer), asked), exactly(asked ? 1 : USUAL_QUESTIONS.length)));
  // La pregunta guardada es la nuestra o la tuya, no la que devuelva Gemini.
  const fresh = (asked ? [asked] : USUAL_QUESTIONS).map((q, i) => ({ question: q, answer: answers[i].answer }));
  const saved = await savedAnswers(repo, jobId);
  let next: Answer[];
  if (asked) {
    const at = saved.findIndex((item) => key(item.question) === key(asked));
    next = at < 0 ? [...saved, ...fresh] : saved.map((item, i) => (i === at ? fresh[0] : item));
  } else next = [...fresh, ...saved.filter((item) => !usual.has(key(item.question)))];
  // Se reserva sitio para las habituales: si las sueltas no caben, salen las más antiguas.
  const extra = next.filter((item) => !usual.has(key(item.question)));
  const dropped = new Set(extra.slice(0, Math.max(0, extra.length - (MAX_ANSWERS - USUAL_QUESTIONS.length))));
  next = next.filter((item) => !dropped.has(item));
  await repo.saveAnalysis(jobId, { form_answers: { answers: next } });
  return checked(next, base, job, docs);
}

import { z } from "zod";
import { withAiQuota } from "./access";
import { assembleCv, dropMissing, lockFixedFacts } from "./assemble";
import { baseText, findCvClaims, findLetterClaims, mentions } from "./claims";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { adjustPrompt, cvPrompt, letterPrompt, type OfferInput } from "./prompts";
import type { BaseRow, DocRow, Fact, StudioJob, StudioRepo } from "./repository";
import { copiedTexts, fixedTexts, localize, localizeTexts, pendingTexts, pruneLabels, translate } from "./translate";
import {
  aiCvSchema, aiLetterSchema, cvContentSchema, docKindSchema, languageSchema, letterSchema,
  type Claim, type CvContent, type DocKind, type Labels, type Language, type LetterContent, type Origin,
} from "./types";

export const MIN_OFFER_TEXT = 200;
const id = z.string().min(1);
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("generate"), kind: docKindSchema, language: languageSchema, offerText: z.string().trim().max(20000).optional() }),
  z.object({ action: z.literal("adjust"), kind: docKindSchema, parentId: id, instruction: z.string().trim().min(1).max(2000) }),
  z.object({ action: z.literal("translate"), kind: docKindSchema, parentId: id }),
  z.object({ action: z.literal("edit"), kind: docKindSchema, parentId: id, content: z.unknown() }),
  z.object({ action: z.literal("restore"), kind: docKindSchema, versionId: id }),
]);
const factSchema = z.object({ value: z.string().trim().min(1).max(100), context: z.string().trim().max(1000) });

export type StudioVersion = DocRow & { outdated: boolean; /** Está en inglés, pero conserva datos sin traducir. */ untranslated: boolean };
export type StudioData = {
  job: StudioJob;
  base: { content: BaseRow["content"]; facts: Fact[]; hasPhoto: boolean } | null;
  versions: StudioVersion[];
  offerText: string;
};

const badRequest = () => new StudioError("Petición no válida.", 400, "bad_request");
const outdated = () => new StudioError("Tu CV base ha cambiado demasiado. Genera de nuevo este documento.", 409, "outdated");
const values = (base: BaseRow) => base.confirmed_facts.map((f) => f.value);

/** Lleva una versión al CV base vigente. Es `null` si usa apartados que ya no existen. */
function rebase(doc: Pick<DocRow, "kind" | "content">, base: BaseRow): CvContent | LetterContent | null {
  if (doc.kind === "cover_letter") {
    const labels = pruneLabels(doc.content.labels, base.content);
    return { paragraphs: (doc.content as LetterContent).paragraphs, ...(Object.keys(labels).length ? { labels } : {}) };
  }
  const kept = dropMissing(doc.content as CvContent, base.content);
  return kept && lockFixedFacts(kept, base.content);
}

function claimsFor(doc: Pick<DocRow, "kind" | "content" | "missing_skills" | "offer_text">, base: BaseRow, job: StudioJob): Claim[] {
  const tech = [...job.tech, ...doc.missing_skills];
  return doc.kind === "cv"
    ? findCvClaims(doc.content as CvContent, base.content, values(base), tech)
    : findLetterClaims(doc.content as LetterContent, base.content, values(base), tech, `${job.title}\n${job.company}\n${doc.offer_text}`);
}

function refresh(doc: DocRow, base: BaseRow, job: StudioJob): StudioVersion {
  const content = rebase(doc, base);
  if (!content) return { ...doc, claims: [], outdated: true, untranslated: false };
  const current = { ...doc, content };
  const texts = doc.kind === "cv" ? fixedTexts(base.content) : [base.content.contact];
  const untranslated = doc.language === "en" && pendingTexts(texts, content.labels).length > 0;
  return { ...current, claims: claimsFor(current, base, job), outdated: false, untranslated };
}

export async function requireJob(repo: StudioRepo, jobId: string) {
  const job = await repo.getJob(jobId);
  if (!job) throw new StudioError("No se encontró la oferta.", 404, "not_found");
  return job;
}

export async function requireBase(repo: StudioRepo) {
  const base = await repo.getBase("confirmed");
  if (!base) throw new StudioError("Confirma primero tu CV en «Mi CV».", 409, "base_cv_required");
  return base;
}

export function offerTextFor(job: StudioJob, docs: DocRow[], pasted?: string) {
  if (pasted) return pasted;
  if (job.description.trim().length >= MIN_OFFER_TEXT) return job.description.trim();
  return [...docs].sort((a, b) => b.created_at.localeCompare(a.created_at)).find((d) => d.offer_text)?.offer_text ?? job.description.trim();
}

/** Texto de la oferta para las ayudas que no dejan pegarlo: si es muy corto, explica cómo añadirlo. */
export function requireOfferText(job: StudioJob, docs: DocRow[]) {
  const offer = offerTextFor(job, docs);
  if (offer.length < MIN_OFFER_TEXT) throw new StudioError("La oferta tiene muy poco texto. Abre «Crear CV» en esta oferta, pega allí su descripción completa, crea el documento y vuelve aquí.", 422, "offer_text_required");
  return offer;
}

/** Lo que Gemini sabe de ti y de la oferta. */
export const offerData = (base: BaseRow, job: StudioJob, offer: string) => ({
  base: base.content, offer, title: job.title, company: job.company,
  facts: base.confirmed_facts.map((f) => (f.context ? `${f.value} (contexto: ${f.context})` : f.value)),
});

export async function getStudio(repo: StudioRepo, jobId: string): Promise<StudioData> {
  const job = await requireJob(repo, jobId);
  const [base, docs] = [await repo.getBase("confirmed"), await repo.listDocs(jobId)];
  return {
    job,
    base: base && { content: base.content, facts: base.confirmed_facts, hasPhoto: !!base.photo_path },
    versions: base ? docs.map((doc) => refresh(doc, base, job)) : [],
    offerText: offerTextFor(job, docs),
  };
}

export async function runAction(repo: StudioRepo, generate: Generate, jobId: string, input: unknown, limit: number): Promise<StudioVersion> {
  const parsed = actionSchema.safeParse(input);
  if (!parsed.success) throw badRequest();
  const action = parsed.data;
  const { kind } = action;
  const job = await requireJob(repo, jobId);
  const base = await requireBase(repo);
  const allDocs = await repo.listDocs(jobId);
  const docs = allDocs.filter((d) => d.kind === kind);
  const latest = docs[0] as DocRow | undefined;

  const save = async (content: CvContent | LetterContent, origin: Origin, from: Pick<DocRow, "language" | "offer_text" | "missing_skills"> & { parent_id: string | null; instruction?: string }) => {
    const draft = { kind, content, missing_skills: from.missing_skills, offer_text: from.offer_text };
    const row = await repo.insertDoc({
      ...draft, job_id: jobId, version: (latest?.version ?? 0) + 1, language: from.language, origin,
      claims: claimsFor(draft, base, job), instruction: from.instruction ?? null, parent_id: from.parent_id, base_cv_id: base.id,
    });
    return refresh(row, base, job);
  };
  // Las versiones en inglés de esta oferta comparten traducciones: no cambian de una a otra ni se piden dos veces.
  const knownLabels = (language: Language): Labels => language === "es" ? {} : pruneLabels(
    Object.assign({}, ...allDocs.filter((d) => d.language === language).map((d) => d.content.labels).reverse()), base.content);
  const write = (operation: string, prompt: string, language: Language, current?: CvContent | LetterContent) => withAiQuota(repo, operation, limit, async () => {
    const labelsFor = (texts: string[], known: Labels) => (language === "es" ? Promise.resolve(known) : translate(generate, texts, known));
    // Al generar desde cero se reintenta lo que se quedó igual; al ajustar, no.
    const reusable = Object.entries(knownLabels(language)).filter(([source, text]) => current || source !== text);
    const fixed = labelsFor(fixedTexts(base.content), Object.fromEntries(reusable));
    // Una respuesta que olvide una carencia ya detectada no debe apagar su aviso.
    const known = [...(current ? latest?.missing_skills ?? [] : []), ...(kind === "cover_letter" ? allDocs.find((d) => d.kind === "cv")?.missing_skills ?? [] : [])];
    const missing = (found: string[], labels: Labels) => {
      const source = [baseText(base.content), ...Object.values(labels)].join("\n");
      return [...new Set([...found.map((s) => s.trim()), ...known])].filter((skill) => skill && mentions(source, skill) < 0);
    };
    if (kind === "cv") {
      const [answer, names] = await Promise.all([generate(prompt, aiCvSchema), fixed]);
      const { content, missingSkills } = assembleCv(answer, base.content, current as CvContent | undefined, names);
      const labels = await labelsFor(copiedTexts(content, base.content), names);
      return { content: lockFixedFacts({ ...localizeTexts(content, labels), labels }, base.content), missingSkills: missing(missingSkills, labels) };
    }
    const [{ paragraphs, missing_skills }, labels] = await Promise.all([generate(prompt, aiLetterSchema), fixed]);
    return { content: { paragraphs, ...(Object.keys(labels).length ? { labels } : {}) }, missingSkills: missing(missing_skills, labels) };
  });
  const offerInput = (offer: string, language: OfferInput["language"]): OfferInput => ({ ...offerData(base, job, offer), language });

  if (action.action === "generate") {
    const offer = offerTextFor(job, allDocs, action.offerText);
    if (offer.length < MIN_OFFER_TEXT) throw new StudioError("La oferta tiene muy poco texto. Pega aquí su descripción completa.", 422, "offer_text_required");
    const input = offerInput(offer, action.language);
    const { content, missingSkills } = await write(kind, kind === "cv" ? cvPrompt(input) : letterPrompt(input), action.language);
    return save(content, "gemini", { language: action.language, offer_text: offer, missing_skills: missingSkills, parent_id: null });
  }

  if (action.action === "restore") {
    const version = docs.find((d) => d.id === action.versionId);
    if (!version) throw new StudioError("No se encontró esa versión.", 404, "not_found");
    const content = rebase(version, base);
    if (!content) throw outdated();
    return save(content, "restore", { ...version, parent_id: version.id, instruction: undefined });
  }

  if (!latest || latest.id !== action.parentId) throw new StudioError("Hay una versión más reciente. Recarga antes de guardar.", 409, "version_conflict");
  const current = rebase(latest, base);
  if (!current) throw outdated();

  if (action.action === "translate") {
    if (latest.language !== "en") throw badRequest();
    const content = await withAiQuota(repo, "translate", limit, async () => {
      const texts = [...fixedTexts(base.content), ...(kind === "cv" ? copiedTexts(current as CvContent, base.content) : [])];
      const labels = await translate(generate, texts, knownLabels("en"));
      return kind === "cv"
        ? lockFixedFacts({ ...localizeTexts(current as CvContent, labels), labels }, base.content)
        : { paragraphs: (current as LetterContent).paragraphs, labels };
    });
    return save(content, "adjust", { ...latest, parent_id: latest.id, instruction: "Traducir lo que faltaba" });
  }

  if (action.action === "edit") {
    const edited = (kind === "cv" ? cvContentSchema : letterSchema).safeParse(action.content);
    if (!edited.success) throw badRequest();
    const content = rebase({ kind, content: { ...edited.data, labels: latest.content.labels } }, base);
    if (!content) throw outdated();
    return save(content, "edit", { ...latest, parent_id: latest.id, instruction: undefined });
  }

  const { content, missingSkills } = await write("adjust", adjustPrompt({
    ...offerInput(latest.offer_text, latest.language), kind: kind as DocKind, current, instruction: action.instruction,
  }), latest.language, current);
  return save(content, "adjust", {
    ...latest, parent_id: latest.id, instruction: action.instruction,
    missing_skills: missingSkills,
  });
}

export async function confirmFact(repo: StudioRepo, input: unknown): Promise<void> {
  const fact = factSchema.safeParse(input);
  if (!fact.success) throw badRequest();
  const base = await requireBase(repo);
  if (base.confirmed_facts.some((f) => f.value === fact.data.value)) return;
  await repo.updateBase(base.id, { confirmed_facts: [...base.confirmed_facts, fact.data] });
}

/** Documento listo para PDF. Falla si quedan avisos por resolver. */
export async function loadPrintable(repo: StudioRepo, docId: string) {
  const doc = await repo.getDoc(docId);
  if (!doc) throw new StudioError("No se encontró el documento.", 404, "not_found");
  const [job, base] = [await requireJob(repo, doc.job_id), await requireBase(repo)];
  const version = refresh(doc, base, job);
  if (version.outdated) throw outdated();
  if (version.untranslated) throw new StudioError("Quedan datos sin traducir. Recarga la página y vuelve a descargar.", 409, "translation_pending");
  if (version.claims.length) throw new StudioError("Resuelve los avisos antes de descargar.", 409, "claims_pending");
  const photo = doc.kind === "cv" && base.photo_path ? await repo.download(base.photo_path) : null;
  return { kind: doc.kind, language: doc.language, content: version.content, base: localize(base.content, version.content.labels), job, photo };
}

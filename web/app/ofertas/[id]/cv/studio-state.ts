import { containsClaim, findCvClaims, findLetterClaims } from "../../../../lib/cv/claims";
import type { StudioData, StudioVersion } from "../../../../lib/cv/service";
import type { Claim, CvContent, DocKind, Language, LetterContent } from "../../../../lib/cv/types";

type Content = CvContent | LetterContent;
export type StudioState = {
  data: StudioData | null;
  kind: DocKind;
  /** Ediciones sin guardar de cada documento, sobre la versión que indica `parentId`. */
  drafts: Record<DocKind, { parentId: string; content: Content } | null>;
  busy: string | null;
  error: string | null;
};
export type StudioEvent =
  | { type: "loaded"; data: StudioData }
  | { type: "tab"; kind: DocKind }
  | { type: "edited"; content: Content }
  | { type: "discarded" }
  | { type: "started"; task: string }
  | { type: "finished" }
  | { type: "saved"; version: StudioVersion }
  | { type: "failed"; message: string };

export const initialState: StudioState = { data: null, kind: "cv", drafts: { cv: null, cover_letter: null }, busy: null, error: null };

export const versionsOf = (state: StudioState) => state.data?.versions.filter((v) => v.kind === state.kind) ?? [];

/** Lo que se ve en pantalla: la última versión con las ediciones sin guardar encima. */
export function current(state: StudioState): (StudioVersion & { dirty: boolean }) | null {
  const latest = versionsOf(state)[0];
  if (!latest) return null;
  const draft = state.drafts[state.kind];
  return draft ? { ...latest, id: draft.parentId, content: draft.content, dirty: true } : { ...latest, dirty: false };
}

export function studioReducer(state: StudioState, event: StudioEvent): StudioState {
  switch (event.type) {
    case "loaded": return { ...state, data: event.data, busy: null };
    case "tab": return { ...state, kind: event.kind, error: null };
    case "edited": {
      const doc = current(state);
      return doc ? { ...state, drafts: { ...state.drafts, [state.kind]: { parentId: doc.id, content: event.content } } } : state;
    }
    case "discarded": return { ...state, error: null, drafts: { ...state.drafts, [state.kind]: null } };
    case "started": return { ...state, busy: event.task, error: null };
    case "finished": return { ...state, busy: null };
    case "failed": return { ...state, busy: null, error: event.message };
    case "saved": return {
      ...state, busy: null, error: null,
      drafts: { ...state.drafts, [event.version.kind]: null },
      data: state.data && { ...state.data, versions: [event.version, ...state.data.versions] },
    };
  }
}

export function liveClaims(state: StudioState): Claim[] {
  const doc = current(state);
  const base = state.data?.base;
  if (!doc || !base || !state.data || doc.outdated) return [];
  const facts = base.facts.map((f) => f.value);
  const { job } = state.data;
  const tech = [...job.tech, ...doc.missing_skills];
  return doc.kind === "cv"
    ? findCvClaims(doc.content as CvContent, base.content, facts, tech)
    : findLetterClaims(doc.content as LetterContent, base.content, facts, tech, `${job.title}\n${job.company}\n${doc.offer_text}`);
}

export function canDownload(state: StudioState): boolean {
  const doc = current(state);
  return !!doc && !doc.dirty && !doc.outdated && !state.busy && liveClaims(state).length === 0;
}

/** Guarda primero lo editado para que una versión nueva parta de ello. */
export async function afterSaving(state: StudioState, save: () => Promise<string>, next: (parentId: string) => Promise<void>) {
  const doc = current(state);
  if (!doc) return;
  await next(doc.dirty ? await save() : doc.id);
}

/** Para proponer el idioma del documento: el de la oferta. */
export const offerLanguage = (text: string): Language => (text.match(/\b(the|and|with|you|for)\b/gi)?.length ?? 0) > (text.match(/\b(el|la|los|con|para|que|una?)\b/gi)?.length ?? 0) ? "en" : "es";

const withoutSentence = (text: string, claim: Claim) =>
  text.split(/(?<=[.!?])\s+/).filter((sentence) => !containsClaim(sentence, claim)).join(" ");

/** Elimina la frase que contiene el dato sin respaldo. */
export function removeClaim(content: Content, claim: Claim): Content {
  const [section, id, , index] = claim.path.split(".");
  if ("paragraphs" in content) {
    const paragraphs = content.paragraphs
      .map((p, i) => (i === Number(id) ? withoutSentence(p, claim) : p)).filter(Boolean);
    return paragraphs.length ? { ...content, paragraphs } : content;
  }
  if (section === "summary") return { ...content, summary: withoutSentence(content.summary, claim) };
  if (section === "projects") return {
    ...content, projects: content.projects.map((p) => (p.id === id ? { ...p, description: withoutSentence(p.description, claim) } : p)),
  };
  return {
    ...content,
    experience: content.experience.map((e) => (e.id === id
      ? { ...e, bullets: e.bullets.map((b, i) => (i === Number(index) ? withoutSentence(b, claim) : b)).filter(Boolean) }
      : e)),
  };
}

import { InvalidAiResponse, StudioError } from "./errors";
import { localize, pruneLabels, translated } from "./translate";
import { isRepo, type AiCv, type BaseCv, type CvContent, type ExtractedCv, type Labels } from "./types";

const MAX_REPOS = 3;

const norm = (value: string) => value.trim().toLocaleLowerCase("es");
const clean = (values: string[]) => values.map((v) => v.trim()).filter(Boolean);

function byId<T extends { id: string }>(items: T[], known: { id: string }[]): Map<string, T> {
  const ids = new Set(known.map((k) => k.id));
  const map = new Map(items.map((item) => [item.id, item]));
  if (map.size !== items.length || items.some((item) => !ids.has(item.id))) throw new InvalidAiResponse();
  return map;
}

/**
 * Une los textos de Gemini con los hechos fijos, que siempre salen del CV base.
 * Al ajustar se parte de `current`: lo que el usuario quitó no vuelve, y Gemini puede omitir proyectos.
 */
export function assembleCv(ai: AiCv, base: BaseCv, current?: CvContent, labels: Labels = {}): { content: CvContent; missingSkills: string[] } {
  const from = current ?? base;
  const experience = byId(ai.experience, base.experience);
  const projects = byId(ai.projects, base.projects);
  // Una habilidad y su traducción son la misma.
  const originals = new Map(Object.entries(labels).map(([source, text]) => [norm(text), norm(source)]));
  const key = (skill: string) => originals.get(norm(skill)) ?? norm(skill);
  const owned = new Set(base.skills.flatMap((s) => s.items.map(key)));
  const rank = new Map(ai.skills.map((skill, i) => [key(skill), i]));
  const order = (skill: string) => rank.get(key(skill)) ?? Number.MAX_SAFE_INTEGER;
  const missing = new Map(
    clean([...ai.skills, ...ai.missing_skills]).filter((s) => !owned.has(key(s))).map((s) => [norm(s), s]),
  );
  let repos = 0;
  const chosen = ai.projects.map((p) => p.id).filter((id) => from.projects.some((p) => p.id === id) && (!isRepo({ id }) || ++repos <= MAX_REPOS));
  // Los proyectos propios no se pierden si Gemini los olvida; un repositorio omitido es que no encaja.
  const omitted = from.projects.filter((p) => !isRepo(p) && !projects.has(p.id)).map((p) => p.id);
  const projectOrder = current ? chosen : [...chosen, ...omitted];

  return {
    content: {
      ...structuredClone(from),
      summary: ai.summary.trim() || from.summary,
      experience: from.experience.map((e) => {
        const bullets = clean(experience.get(e.id)?.bullets ?? []);
        return { ...e, bullets: bullets.length ? bullets : [...e.bullets] };
      }),
      skills: from.skills.map((s) => ({ ...s, items: [...s.items].sort((a, b) => order(a) - order(b)) })),
      projects: projectOrder.map((id) => {
        const original = from.projects.find((p) => p.id === id)!;
        const why = isRepo(original) && projects.get(id)?.why?.trim().slice(0, 500);
        return { ...original, description: projects.get(id)?.description.trim() || original.description, ...(why ? { why } : {}) };
      }),
    },
    missingSkills: [...missing.values()],
  };
}

/** Una edición puede cambiar textos, ordenar o quitar elementos, pero no alterar hechos ni añadirlos. Los hechos salen traducidos si hay `labels`. */
export function lockFixedFacts(edited: CvContent, original: BaseCv): CvContent {
  const labels = pruneLabels(edited.labels, original);
  const base = localize(original, labels);
  const find = <T extends { id: string }>(items: T[], id: string): T => {
    const found = items.find((item) => item.id === id);
    if (!found) throw new StudioError("Ese apartado no está en tu CV. Añádelo primero en «Mi CV».", 400, "unknown_item");
    return found;
  };
  const owned = new Map([original, base].flatMap((cv) =>
    cv.skills.flatMap((s, g) => s.items.map((item, i): [string, string] => [norm(item), base.skills[g].items[i]]))));
  return {
    name: base.name,
    contact: base.contact,
    summary: edited.summary,
    experience: edited.experience.map((e) => ({ ...find(base.experience, e.id), bullets: clean(e.bullets) })),
    education: edited.education.map((e) => ({ ...find(base.education, e.id) })),
    skills: edited.skills
      .map((s) => ({ category: translated(s.category, labels), items: s.items.flatMap((item) => owned.get(norm(item)) ?? []) }))
      .filter((s) => s.items.length),
    projects: edited.projects.map((p) => ({ ...find(base.projects, p.id), description: p.description, ...(p.why ? { why: p.why } : {}) })),
    ...(Object.keys(labels).length ? { labels } : {}),
  };
}

/** Descarta los apartados que ya no están en el CV base. Es `null` si no queda ninguno: es otro CV. */
export function dropMissing(content: CvContent, base: BaseCv): CvContent | null {
  const keep = <T extends { id: string }>(items: T[], known: { id: string }[]) => items.filter((i) => known.some((k) => k.id === i.id));
  const count = (cv: CvContent) => cv.experience.length + cv.education.length + cv.projects.length;
  const kept = {
    ...content,
    experience: keep(content.experience, base.experience),
    education: keep(content.education, base.education),
    projects: keep(content.projects, base.projects),
  };
  return count(content) && !count(kept) ? null : kept;
}

const newId = () => globalThis.crypto.randomUUID();

/** Da identificadores a un CV recién leído y descarta apartados vacíos. */
export function withIds(cv: ExtractedCv): BaseCv {
  return {
    ...cv,
    experience: cv.experience.filter((e) => e.role.trim() || e.company.trim())
      .map((e) => ({ id: newId(), ...e, role: e.role.trim() || e.company, bullets: clean(e.bullets) })),
    education: cv.education.filter((e) => e.degree.trim() || e.institution.trim())
      .map((e) => ({ id: newId(), ...e, degree: e.degree.trim() || e.institution })),
    skills: cv.skills.map((s) => ({ ...s, items: clean(s.items) })).filter((s) => s.items.length),
    projects: cv.projects.filter((p) => p.name.trim()).map((p) => ({ id: newId(), ...p })),
  };
}

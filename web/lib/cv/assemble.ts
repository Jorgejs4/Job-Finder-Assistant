import { InvalidAiResponse, StudioError } from "./errors";
import type { AiCv, BaseCv, CvContent, ExtractedCv } from "./types";

const norm = (value: string) => value.trim().toLocaleLowerCase("es");
const clean = (values: string[]) => values.map((v) => v.trim()).filter(Boolean);

function byId<T extends { id: string }>(items: T[], known: { id: string }[]): Map<string, T> {
  const ids = new Set(known.map((k) => k.id));
  const map = new Map(items.map((item) => [item.id, item]));
  if (map.size !== items.length || items.some((item) => !ids.has(item.id))) throw new InvalidAiResponse();
  return map;
}

/** Une los textos de Gemini con los hechos fijos, que siempre salen del CV base. */
export function assembleCv(ai: AiCv, base: BaseCv): { content: CvContent; missingSkills: string[] } {
  const experience = byId(ai.experience, base.experience);
  const projects = byId(ai.projects, base.projects);
  const owned = new Set(base.skills.flatMap((s) => s.items.map(norm)));
  const rank = new Map(ai.skills.map((skill, i) => [norm(skill), i]));
  const order = (skill: string) => rank.get(norm(skill)) ?? Number.MAX_SAFE_INTEGER;
  const missing = new Map(
    clean([...ai.skills, ...ai.missing_skills]).filter((s) => !owned.has(norm(s))).map((s) => [norm(s), s]),
  );
  const chosen = ai.projects.map((p) => p.id);
  const projectOrder = [...chosen, ...base.projects.map((p) => p.id).filter((id) => !projects.has(id))];

  return {
    content: {
      ...structuredClone(base),
      summary: ai.summary.trim() || base.summary,
      experience: base.experience.map((e) => {
        const bullets = clean(experience.get(e.id)?.bullets ?? []);
        return { ...e, bullets: bullets.length ? bullets : [...e.bullets] };
      }),
      skills: base.skills.map((s) => ({ ...s, items: [...s.items].sort((a, b) => order(a) - order(b)) })),
      projects: projectOrder.map((id) => {
        const original = base.projects.find((p) => p.id === id)!;
        return { ...original, description: projects.get(id)?.description.trim() || original.description };
      }),
    },
    missingSkills: [...missing.values()],
  };
}

/** Una edición puede cambiar textos, ordenar o quitar elementos, pero no alterar hechos ni añadirlos. */
export function lockFixedFacts(edited: CvContent, base: BaseCv): CvContent {
  const find = <T extends { id: string }>(items: T[], id: string): T => {
    const found = items.find((item) => item.id === id);
    if (!found) throw new StudioError("Ese apartado no está en tu CV. Añádelo primero en «Mi CV».", 400, "unknown_item");
    return found;
  };
  const owned = new Map(base.skills.flatMap((s) => s.items.map((item) => [norm(item), item])));
  return {
    name: base.name,
    contact: base.contact,
    summary: edited.summary,
    experience: edited.experience.map((e) => ({ ...find(base.experience, e.id), bullets: clean(e.bullets) })),
    education: edited.education.map((e) => ({ ...find(base.education, e.id) })),
    skills: edited.skills
      .map((s) => ({ category: s.category, items: s.items.flatMap((item) => owned.get(norm(item)) ?? []) }))
      .filter((s) => s.items.length),
    projects: edited.projects.map((p) => ({ ...find(base.projects, p.id), description: p.description })),
  };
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

import { mentions } from "../cv/claims";
import type { Requirement } from "./requirements";

export type LearnOffer = { id: string; title: string; company: string; tech: string[]; requirements: Requirement[] };
export type Skill = { name: string; count: number; essential: number; only: number; examples: { id: string; title: string; company: string }[] };
export type LearningPlan = { offers: number; learn: Skill[]; prove: Skill[] };

type List = "learn" | "prove";
const LIMIT = 12, MIN_OFFERS = 2, EXAMPLES = 3;
/** Lo que anota el buscador cuando tu CV nombra algo pero no cuenta dónde lo has usado (LEVELS en el trabajador). */
const UNPROVEN = "experiencia demostrada";

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Une las formas de escribir una tecnología: React.js = React, HTML5 = HTML. S3 y EC2 se quedan como están. */
export function techKey(name: string): string {
  let key = plain(name).trim().replace(/[.\s]js$/, "");
  const unversioned = key.replace(/(?:[\s.]*\bv)?[\s.]*\d+(?:\.\d+)*$/, "");
  if ((unversioned.match(/\p{L}/gu)?.length ?? 0) >= 3) key = unversioned;
  return key.replace(/[^\p{L}\d+#]/gu, "");
}

const sameOffer = (offer: LearnOffer) => {
  const [title, company] = [offer.title, offer.company].map((text) => plain(text).replace(/[^\p{L}\d+#]+/gu, " ").trim());
  return company ? `${title}|${company}` : offer.id;
};

/** «Python, Java o Go»: con una basta. Los nombres se quitan antes para no confundir la barra de «CI/CD». */
function isChoice(text: string, names: string[]) {
  const rest = names.reduce((left, name) => left.split(name).join("·"), text);
  return /\s(?:o|u|or)\s|·\s*\/\s*·/i.test(rest);
}

/** Qué te falta en las ofertas que casi encajan: lo que no está en tu CV y lo que está pero no demuestras. */
export function learningPlan(offers: LearnOffer[], owned: string[]): LearningPlan {
  const seen = new Set<string>();
  const unique = offers.filter((offer) => { const id = sameOffer(offer); return !seen.has(id) && !!seen.add(id); });

  // Todas las formas vistas de cada tecnología y cuántas veces sale cada una.
  const spellings = new Map<string, Map<string, number>>();
  for (const offer of unique) for (const raw of offer.tech) {
    const name = raw.trim(), id = techKey(name);
    if (!id) continue;
    const names = spellings.get(id) ?? new Map<string, number>();
    spellings.set(id, names.set(name, (names.get(name) ?? 0) + 1));
  }
  const names = (id: string) => [...spellings.get(id)!.keys()];
  const named = (text: string, id: string) => names(id).some((name) => mentions(text, name) >= 0);
  const mine = new Set(owned.map(techKey)), cv = owned.join("\n");
  const inCv = (id: string) => mine.has(id) || named(cv, id);

  const lists = { learn: new Map<string, Skill>(), prove: new Map<string, Skill>() };
  for (const offer of unique) {
    const tech = [...new Set(offer.tech.map((name) => techKey(name.trim())).filter(Boolean))];
    const found = new Map<string, { list: List; id: string; essential: boolean }>();
    // Lo imprescindible sin cumplir: cada requisito, con las tecnologías que lo resolverían por sí solas.
    const blockers: Set<string>[] = [];
    for (const item of offer.requirements) {
      if (item.met) continue;
      const missing = item.missing.trim(), unproven = plain(missing) === UNPROVEN;
      const gaps = tech.filter((id) => named(item.text, id)).flatMap((id): { id: string; list: List }[] => {
        if (missing && !unproven && !named(missing, id)) return []; // Falta otra cosa, no esta.
        const has = inCv(id) || named(item.evidence, id);
        return !has ? [{ id, list: "learn" }] : unproven ? [{ id, list: "prove" }] : [];
      });
      for (const { id, list } of gaps) {
        const at = `${list}:${id}`;
        found.set(at, { list, id, essential: item.essential || !!found.get(at)?.essential });
      }
      if (item.essential) blockers.push(new Set(gaps.length === 1 || isChoice(item.text, gaps.flatMap((gap) => names(gap.id))) ? gaps.map((gap) => gap.id) : []));
    }
    for (const { list, id, essential } of found.values()) {
      const skill = lists[list].get(id) ?? { name: [...spellings.get(id)!].sort((a, b) => b[1] - a[1])[0][0], count: 0, essential: 0, only: 0, examples: [] };
      skill.count += 1;
      if (essential) skill.essential += 1;
      if (blockers.length && blockers.every((options) => options.has(id))) skill.only += 1;
      if (skill.examples.length < EXAMPLES) skill.examples.push({ id: offer.id, title: offer.title, company: offer.company });
      lists[list].set(id, skill);
    }
  }
  const top = (skills: Map<string, Skill>) => [...skills.values()].filter((skill) => skill.count >= MIN_OFFERS)
    .sort((a, b) => b.essential - a.essential || b.count - a.count || a.name.localeCompare(b.name, "es")).slice(0, LIMIT);
  return { offers: unique.length, learn: top(lists.learn), prove: top(lists.prove) };
}

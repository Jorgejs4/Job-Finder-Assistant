import { z } from "zod";
import type { Generate } from "./gemini";
import { translatePrompt } from "./prompts";
import { isRepo, type BaseCv, type CvContent, type Labels } from "./types";

export const translationSchema = z.object({ items: z.array(z.object({ id: z.string(), text: z.string() })) });

/** Límite de los campos cortos (habilidades, fechas y categorías). */
const SHORT = 100;

export const translated = (text: string, labels: Labels = {}) => (Object.hasOwn(labels, text) ? labels[text] : text);

/** Datos fijos que se traducen. Nombre, empresas y centros son nombres propios. */
export const fixedTexts = (base: BaseCv): string[] => [
  base.contact,
  ...base.experience.flatMap((e) => [e.role, e.period]),
  ...base.education.flatMap((e) => [e.degree, e.year]),
  ...base.skills.flatMap((s) => [s.category, ...s.items]),
  ...base.projects.filter((p) => !isRepo(p)).map((p) => p.name),
];

const freeTexts = (cv: BaseCv): string[] =>
  [cv.summary, ...cv.experience.flatMap((e) => e.bullets), ...cv.projects.map((p) => p.description)];

/** Textos que Gemini omitió y se han copiado del CV base. */
export function copiedTexts(content: CvContent, base: BaseCv): string[] {
  const original = new Set(freeTexts(base));
  return freeTexts(content).filter((text) => original.has(text));
}

/** Aplica las traducciones a los datos fijos. */
export function localize(base: BaseCv, labels: Labels = {}): BaseCv {
  const t = (text: string) => translated(text, labels);
  return {
    ...base,
    contact: t(base.contact),
    experience: base.experience.map((e) => ({ ...e, role: t(e.role), period: t(e.period) })),
    education: base.education.map((e) => ({ ...e, degree: t(e.degree), year: t(e.year) })),
    skills: base.skills.map((s) => ({ category: t(s.category), items: s.items.map(t) })),
    projects: base.projects.map((p) => ({ ...p, name: t(p.name) })),
  };
}

/** Aplica las traducciones a los textos libres. Solo al generar: después mandan las ediciones del usuario. */
export function localizeTexts(content: CvContent, labels: Labels): CvContent {
  const t = (text: string) => translated(text, labels);
  return {
    ...content,
    summary: t(content.summary),
    experience: content.experience.map((e) => ({ ...e, bullets: e.bullets.map(t) })),
    projects: content.projects.map((p) => ({ ...p, description: t(p.description) })),
  };
}

/** Quita las traducciones de textos que ya no están en el CV base: no pueden respaldar nada. */
export function pruneLabels(labels: Labels | undefined, base: BaseCv): Labels {
  const known = new Set([...fixedTexts(base), ...freeTexts(base)]);
  return Object.fromEntries(Object.entries(labels ?? {}).filter(([source]) => known.has(source)));
}

const digits = (text: string) => (text.match(/\d+/g) ?? []).sort().join(" ");
const addresses = (text: string) => text.split(/[\s|,;]+/).filter((word) => /[@/]|\p{L}\.\p{L}/u.test(word));

/** Una traducción no puede cambiar cifras, correos ni enlaces, ni desbordar el campo. */
function isFaithful(source: string, text: string): boolean {
  return !!text && text.length <= Math.max(SHORT, source.length > SHORT ? source.length * 2 : 0)
    && digits(source) === digits(text) && addresses(source).every((address) => text.includes(address));
}

/** Textos con palabras que aún no se han enviado a traducir. */
export const pendingTexts = (texts: string[], known: Labels = {}): string[] =>
  [...new Set(texts)].filter((text) => /\p{L}{2,}/u.test(text) && !Object.hasOwn(known, text));

/** Traduce al inglés lo que falte en `known`. Lo que no supere la comprobación se anota igual que estaba, para no pedirlo sin fin. */
export async function translate(generate: Generate, texts: string[], known: Labels): Promise<Labels> {
  const pending = pendingTexts(texts, known);
  if (!pending.length) return known;
  const { items } = await generate(translatePrompt(pending), translationSchema);
  const found = items.flatMap(({ id, text }): [string, string][] => {
    const source = pending[Number(id)];
    const value = text.trim();
    return source !== undefined && isFaithful(source, value) ? [[source, value]] : [];
  });
  return { ...known, ...Object.fromEntries(pending.map((text) => [text, text])), ...Object.fromEntries(found) };
}

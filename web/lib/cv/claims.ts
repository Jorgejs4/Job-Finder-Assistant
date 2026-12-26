import type { BaseCv, Claim, CvContent, LetterContent } from "./types";

// Miles ("1.000", "1 000") o número simple con decimales, y unidad opcional.
// Los dígitos pegados a una letra anterior (OAuth2, S3) son nombres, no cifras.
const NUMBER = /(?<![\p{L}\d_.,])(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)(\s*%|\s+por ciento(?!\p{L})|\s+percent(?!\p{L})|[kKmM](?![\p{L}\d]))?/gu;
const GAP = /\b(no (?:tengo|cuento|he|domino|conozco|dispongo)|sin experiencia|aprender|aprendiendo|formarme|don't have|do not have|haven't|have not|no experience|learn|learning)\b/i;

type Found = { key: string; value: string; index: number };

function numbersIn(text: string): Found[] {
  return [...text.matchAll(NUMBER)].map((match) => {
    const [, digits, rawUnit = ""] = match;
    const unit = rawUnit.trim().toLowerCase();
    const plain = /^\d{1,3}(?:[.,\s]\d{3})+$/u.test(digits) ? digits.replace(/\D/g, "") : digits.replace(",", ".");
    const scale = unit === "k" ? 1e3 : unit === "m" ? 1e6 : 1;
    const percent = unit === "%" || unit === "por ciento" || unit === "percent";
    return { key: `${Number(plain) * scale}${percent ? "%" : ""}`, value: match[0].trim(), index: match.index };
  });
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Los nombres de una o dos letras (C, Go, R) exigen la misma mayúscula para no confundirse con palabras. */
export function mentions(text: string, tech: string): number {
  const name = tech.trim();
  if (!name) return -1;
  const flags = name.length <= 2 ? "u" : "iu";
  return text.search(new RegExp(`(?<![\\p{L}\\d_+#])${escape(name)}(?![\\p{L}\\d_+#])`, flags));
}

export function baseText(base: BaseCv): string {
  return [
    base.name, base.contact, base.summary,
    ...base.experience.flatMap((e) => [e.role, e.company, e.period, ...e.bullets]),
    ...base.education.flatMap((e) => [e.degree, e.institution, e.year]),
    ...base.skills.flatMap((s) => [s.category, ...s.items]),
    ...base.projects.flatMap((p) => [p.name, p.description]),
  ].join("\n");
}

function excerpt(text: string, index: number) {
  return text.slice(Math.max(0, index - 40), index + 60).trim();
}

/** Cifras de un texto que no aparecen en su fuente. */
export function unsupportedNumbers(text: string, source: string, path: string): Claim[] {
  const known = new Set(numbersIn(source).map((n) => n.key));
  const seen = new Set<string>();
  return numbersIn(text).flatMap((n) => {
    if (known.has(n.key) || seen.has(n.key)) return [];
    seen.add(n.key);
    return [{ kind: "number" as const, value: n.value, path, excerpt: excerpt(text, n.index) }];
  });
}

function unsupportedTech(text: string, source: string, path: string, offerTech: string[], allowGaps: boolean): Claim[] {
  const scope = allowGaps ? text.split(/(?<=[.!?])\s+/).filter((s) => !GAP.test(s)).join(" ") : text;
  return [...new Set(offerTech.map((t) => t.trim()).filter(Boolean))].flatMap((tech) => {
    const index = mentions(scope, tech);
    if (index < 0 || mentions(source, tech) >= 0) return [];
    return [{ kind: "technology" as const, value: tech, path, excerpt: excerpt(scope, index) }];
  });
}

export function findCvClaims(cv: CvContent, base: BaseCv, facts: string[], offerTech: string[]): Claim[] {
  const source = [baseText(base), ...facts].join("\n");
  const fields: [string, string][] = [
    ["summary", cv.summary],
    ...cv.experience.flatMap((e) => e.bullets.map((b, i): [string, string] => [`experience.${e.id}.bullets.${i}`, b])),
    ...cv.projects.map((p): [string, string] => [`projects.${p.id}.description`, p.description]),
  ];
  return fields.flatMap(([path, text]) => [
    ...unsupportedNumbers(text, source, path),
    ...unsupportedTech(text, source, path, offerTech, false),
  ]);
}

export function findLetterClaims(letter: LetterContent, base: BaseCv, facts: string[], offerTech: string[], offerText: string): Claim[] {
  const source = [baseText(base), ...facts].join("\n");
  return letter.paragraphs.flatMap((text, i) => [
    ...unsupportedNumbers(text, `${source}\n${offerText}`, `paragraphs.${i}`),
    ...unsupportedTech(text, source, `paragraphs.${i}`, offerTech, true),
  ]);
}

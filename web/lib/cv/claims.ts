import type { BaseCv, Claim, CvContent, LetterContent } from "./types";

// Miles ("1.000", "1 000") o número simple con decimales, y unidad opcional.
// Los dígitos pegados a una letra anterior (OAuth2, S3) son nombres, no cifras.
const NUMBER = /(?<![\p{L}\d_.,])(\d{1,3}(?:[.,\u00a0\u202f ]\d{3})+(?!\d)|\d+(?:[.,]\d+)?)(\s*%|\s+por ciento(?!\p{L})|\s+percent(?!\p{L})|[kKmM](?![\p{L}\d]))?/gu;
// Frases que admiten una carencia. Solo valen para lo que se nombra después, en la misma parte de la frase.
const GAP = new RegExp([
  String.raw`\b(?:no (?:tengo|cuento con|dispongo de)|sin)\s+(?:\p{L}+\s+){0,2}?(?:experiencia|conocimientos?)\b`,
  String.raw`\bno (?:domino|conozco|he (?:trabajado|usado|utilizado))\b(?! solo)`,
  String.raw`\b(?:quiero|quisiera|me gustaría|deseo|espero) (?:aprender|formarme)\b`,
  String.raw`\b(?:don['’]t|do not) have\b(?!\s+(?:only|just|any doubt|doubts?)\b)`,
  String.raw`\b(?:haven['’]t|have not) (?:used|worked)\b`,
  String.raw`\b(?:no|without) (?:\p{L}+ )?experience\b`,
  String.raw`\b(?:want|like|eager|keen|hope) to learn\b`,
].join("|"), "iu");
const CLAUSE = /[.!?;:,]\s+|\s(?:y|e|and|pero|but|aunque|although|sino)\s/giu;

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

/** Posición de la primera mención que no va precedida de una carencia declarada. */
function assertedMention(text: string, tech: string): number {
  let from = 0;
  for (;;) {
    const found = mentions(text.slice(from), tech);
    if (found < 0) return -1;
    const index = from + found;
    const before = text.slice(0, index);
    const start = [...before.matchAll(CLAUSE)].reduce((_, m) => m.index + m[0].length, 0);
    if (!GAP.test(before.slice(start))) return index;
    from = index + tech.trim().length;
  }
}

function unsupportedTech(text: string, source: string, path: string, offerTech: string[], allowGaps: boolean): Claim[] {
  return [...new Set(offerTech.map((t) => t.trim()).filter(Boolean))].flatMap((tech) => {
    const index = allowGaps ? assertedMention(text, tech) : mentions(text, tech);
    if (index < 0 || mentions(source, tech) >= 0) return [];
    return [{ kind: "technology" as const, value: tech, path, excerpt: excerpt(text, index) }];
  });
}

/** Si el texto contiene el dato de un aviso, con el mismo criterio con que se detectó. */
export function containsClaim(text: string, claim: Claim): boolean {
  if (claim.kind === "technology") return mentions(text, claim.value) >= 0;
  const key = numbersIn(claim.value)[0]?.key;
  return numbersIn(text).some((n) => n.key === key);
}

export function findCvClaims(cv: CvContent, base: BaseCv, facts: string[], offerTech: string[]): Claim[] {
  const source = [baseText(base), ...Object.values(cv.labels ?? {}), ...facts].join("\n");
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
  const source = [baseText(base), ...Object.values(letter.labels ?? {}), ...facts].join("\n");
  return letter.paragraphs.flatMap((text, i) => [
    ...unsupportedNumbers(text, `${source}\n${offerText}`, `paragraphs.${i}`),
    ...unsupportedTech(text, source, `paragraphs.${i}`, offerTech, true),
  ]);
}

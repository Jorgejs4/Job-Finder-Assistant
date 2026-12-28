/** Lo que pide una oferta y si tu CV lo demuestra. `evidence` es la frase del CV. */
export type Requirement = { text: string; essential: boolean; met: boolean; evidence: string };

/** Los del análisis guardado; null si es de antes de sacarlos. */
export function toRequirements(value: unknown): Requirement[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item) => typeof item?.text === "string" && item.text).map((item) => ({
    text: item.text, essential: item.essential === true, met: item.met === true, evidence: typeof item.evidence === "string" ? item.evidence : "",
  }));
}

export function groupRequirements(items: Requirement[]) {
  return { met: items.filter((item) => item.met), missing: items.filter((item) => !item.met && item.essential), optional: items.filter((item) => !item.met && !item.essential) };
}

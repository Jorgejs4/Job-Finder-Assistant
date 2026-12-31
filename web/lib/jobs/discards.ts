import { normalize } from "./query";
import type { Job } from "./types";

/** Por qué descartas una oferta. Se guarda en su motivo de archivado. */
export const DISCARDS = { demanding: "Pide mucho", boring: "No me interesa", underpaid: "Mal pagada" } as const;
export type Discard = keyof typeof DISCARDS;
export const isDiscard = (value: unknown): value is Discard => typeof value === "string" && Object.hasOwn(DISCARDS, value);

/** «manual» en el motivo es lo que hace que ni el buscador ni el filtro la recuperen. */
const MANUAL = "Archivado manualmente";
export const archivedBy = (reason?: Discard) => (reason ? `${MANUAL}: ${DISCARDS[reason].toLowerCase()}` : MANUAL);
const reasonOf = (job: Job) => (Object.keys(DISCARDS) as Discard[]).find((reason) => job.archived && job.archiveReason === archivedBy(reason));

const MAX_DROP = 30;
/** Parecido a partir del cual una oferta cuenta como de las que descartaste. */
const ALIKE = 0.4;

const words = (job: Job) => new Set(normalize(job.title).split(/[^\p{L}\d+#]+/u).filter((word) => word.length > 1));
const pay = (job: Job) => job.salaryMax || job.salary;

/** Si el motivo por el que descartaste una también vale para esta otra. */
function applies(reason: Discard, discarded: Job, job: Job): boolean {
  if (reason === "demanding") return (job.experience ?? 0) >= (discarded.experience ?? 0);
  if (reason === "underpaid") return pay(discarded) ? pay(job) > 0 && pay(job) <= pay(discarded) : !!job.company && normalize(job.company) === normalize(discarded.company);
  return true;
}

/**
 * Resta encaje a las ofertas parecidas a las que descartaste con un motivo. El parecido es el de sus títulos, y las palabras
 * que llevan muchas ofertas («junior», «de») apenas cuentan. Un descarte resta hasta la mitad del máximo; varios, más.
 */
export function withDiscards(jobs: Job[]): Job[] {
  const discarded = jobs.flatMap((job) => { const reason = reasonOf(job); return reason ? [{ job, reason, words: words(job) }] : []; });
  if (!discarded.length) return jobs;
  const seen = new Map<string, number>();
  for (const job of jobs) for (const word of words(job)) seen.set(word, (seen.get(word) || 0) + 1);
  const weight = (list: Iterable<string>) => { let total = 0; for (const word of list) total += Math.log(1 + jobs.length / seen.get(word)!) ** 2; return total; };
  return jobs.map((job) => {
    if (job.archived || job.status !== "Nuevo" || !job.score) return job;
    const mine = words(job), size = weight(mine);
    const alike = discarded.filter((item) => applies(item.reason, item.job, job))
      .map((item) => ({ ...item, value: weight([...mine].filter((word) => item.words.has(word))) / (Math.sqrt(size * weight(item.words)) || 1) }))
      .filter((item) => item.value >= ALIKE).sort((a, b) => b.value - a.value);
    const points = Math.min(job.score, Math.round(MAX_DROP * (1 - alike.reduce((left, item) => left * (1 - item.value / 2), 1))));
    return points ? { ...job, score: job.score - points, drop: { points, like: alike[0].job.title, reason: DISCARDS[alike[0].reason] } } : job;
  });
}

import { NO_FILTERS, normalize, queryJobs, type Range } from "./query";
import type { Job } from "./types";

export const DAILY = 5;
/** Con menos encaje no compensa el rato de prepararla. */
export const MIN_TODAY = 50;
type Dates = Record<string, { since?: string | null } | undefined>;

/** Cuántas has marcado hoy como aplicadas, con la fecha de tu dispositivo. */
export function sentToday(jobs: Job[], applications: Dates, now = Date.now()): number {
  const today = new Date(now).toDateString();
  return jobs.filter((job) => { const since = applications[job.id]?.since; return job.status === "Aplicado" && !!since && new Date(since).toDateString() === today; }).length;
}

/** Las que toca solicitar: primero las que marcaste como interesantes y luego las que mejor encajan, sin repetir la misma de otro portal. */
export function pickToday(jobs: Job[], range: Range, applications: Dates, now = Date.now()): Job[] {
  const seen = new Set<string>();
  return queryJobs(jobs, "active", NO_FILTERS, range, now)
    .filter((job) => job.status === "Interesado" || (job.status === "Nuevo" && job.score! >= MIN_TODAY))
    .sort((a, b) => Number(b.status === "Interesado") - Number(a.status === "Interesado"))
    .filter((job) => { const key = normalize(`${job.title}|${job.company}`); return !seen.has(key) && seen.add(key); })
    .slice(0, Math.max(0, DAILY - sentToday(jobs, applications, now)));
}

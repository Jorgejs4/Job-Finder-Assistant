import { CHECKED_SOURCES, FRESH_DAYS, RECHECK_MS } from "./availability";
import type { Job, Status } from "./types";

export type Sort = "score" | "recent" | "salary";
export type Filters = { search: string; mode: string; source: string; status: string; minScore: number; minSalary: number;
  /** Años elegidos en el control de experiencia; null usa los guardados. El máximo del control significa sin límite. */
  years: [number, number] | null; unknownYears: boolean; /** Enseña también las de encaje bajo. */ low: boolean; sort: Sort };
export const NO_FILTERS: Filters = { search: "", mode: "", source: "", status: "", minScore: 0, minSalary: 0, years: null, unknownYears: true, low: false, sort: "score" };
/** Por debajo no se enseñan de entrada. Igual que LOW_SCORE en worker/tenant_worker.py. */
export const LOW_SCORE = 40;
export const MAX_YEARS = 10;
export type View = "active" | "unanalyzed" | "archived";

export const normalize = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Años de experiencia que pueden pedir las ofertas y sueldo anual mínimo; null es sin límite. Las prácticas se ven salvo que las ocultes. */
export type Range = { min: number | null; max: number | null; minSalary: number | null; internships?: boolean };
export const ANY_RANGE: Range = { min: null, max: null, minSalary: null };

/** Admite solicitudes, confirmado hace poco en su portal. */
const isOpen = (job: Job, now: number) => !job.closed && Date.parse(job.lastSeen) >= now - FRESH_DAYS * 86_400_000;

/** Solo cuenta un sueldo publicado, y por su tope: una estimación no descarta nada. */
const paysLess = (job: Job, min: number | null) => min !== null && !job.salaryEstimated && job.salary > 0 && (job.salaryMax || job.salary) < min;

/** Lo que has dicho que no quieres ver. */
const unwanted = (job: Job, range: Range) => paysLess(job, range.minSalary) || (range.internships === false && job.internship);
/** Aún no has decidido nada sobre ella y encaja poco contigo. */
const isLow = (job: Job) => job.status === "Nuevo" && job.score !== null && job.score < LOW_SCORE;

/** Sigue abierta, pide la experiencia que buscas y no publica menos de tu mínimo. Lo que la oferta no dice no la oculta. */
export function visible(job: Job, range: Range, now = Date.now()): boolean {
  if (!isOpen(job, now) || unwanted(job, range)) return false;
  return job.experience === null || within(job.experience, range.min, range.max);
}
const within = (years: number, min: number | null, max: number | null) => (min === null || years >= min) && (max === null || years <= max);

/** Dónde empieza el control de experiencia: en el rango guardado. */
export const sliderYears = (range: Range): [number, number] => [Math.min(range.min ?? 0, MAX_YEARS), Math.min(range.max ?? MAX_YEARS, MAX_YEARS)];

export function yearsLabel([min, max]: [number, number]): string {
  if (max === MAX_YEARS) return min === 0 ? "cualquiera" : `${min} años o más`;
  if (min === max) return min === 1 ? "1 año" : `${min} años`;
  return `${min} a ${max} años`;
}

/** Tus candidaturas cerradas siguen en «Candidaturas»; aquí solo sale lo que admite solicitudes. */
export function inView(job: Job, view: View, range: Range = ANY_RANGE, now = Date.now()): boolean {
  if (view === "archived") return job.archived;
  return !job.archived && (view === "unanalyzed") === (job.score === null) && (job.status === "Nuevo" ? visible(job, range, now) : isOpen(job, now));
}

/**
 * Lo que entra en la lista antes de buscar y filtrar. En «Mis ofertas» el control de experiencia sustituye al rango guardado,
 * y enseña también las que se quedaron sin analizar por caer fuera de él.
 */
export function listed(job: Job, view: View, range: Range, { years, unknownYears, low }: Pick<Filters, "years" | "unknownYears" | "low">, now = Date.now()): boolean {
  if (view !== "active") return inView(job, view, range, now);
  if (!low && isLow(job)) return false;
  if (!unknownYears && job.experience === null) return false;
  if (!years) return inView(job, view, range, now);
  if (job.archived || (job.experience !== null && !within(job.experience, years[0], years[1] === MAX_YEARS ? null : years[1]))) return false;
  if (job.score === null && (job.experience === null || within(job.experience, range.min, range.max))) return false;
  return isOpen(job, now) && (job.status !== "Nuevo" || !unwanted(job, range));
}

/** Se puede abrir en su portal y hace rato que no se mira. */
export const isStale = (job: Job, now = Date.now()) => CHECKED_SOURCES.includes(job.source) && !job.closed && !(Date.parse(job.lastSeen) > now - RECHECK_MS);

const TOP = 30;
/** De las primeras que vas a ver, las que conviene volver a comprobar en su portal. */
export function toCheck(jobs: Job[], range: Range, tried: ReadonlySet<string>, now = Date.now()): string[] {
  return queryJobs(jobs, "active", NO_FILTERS, range, now).slice(0, TOP)
    .filter((job) => isStale(job, now) && !tried.has(job.id)).map((job) => job.id);
}

export function queryJobs(jobs: Job[], view: View, filters: Filters, range: Range = ANY_RANGE, now = Date.now()): Job[] {
  const words = normalize(filters.search).split(/\s+/).filter(Boolean);
  const found = jobs.filter((job) => {
    if (!listed(job, view, range, filters, now)) return false;
    if (filters.mode && job.mode !== filters.mode) return false;
    if (filters.source && job.source !== filters.source) return false;
    if (filters.status && job.status !== filters.status) return false;
    if (filters.minScore && (job.score ?? 0) < filters.minScore) return false;
    if (filters.minSalary && job.salary < filters.minSalary) return false;
    if (!words.length) return true;
    const text = normalize([job.title, job.company, job.location, ...job.tech].join(" "));
    return words.every((word) => text.includes(word));
  });
  const recent = (a: Job, b: Job) => b.createdAt.localeCompare(a.createdAt);
  const by = { recent, score: (a: Job, b: Job) => (b.score ?? -1) - (a.score ?? -1) || recent(a, b), salary: (a: Job, b: Job) => b.salary - a.salary || recent(a, b) };
  return found.sort(by[filters.sort]);
}

export function countBy(jobs: Job[], pick: (job: Job) => string): { name: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const job of jobs) { const name = pick(job); if (name) counts.set(name, (counts.get(name) || 0) + 1); }
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

/** Tecnologías más pedidas, marcando las que ya aparecen en tu CV. */
export function skillDemand(jobs: Job[], owned: string[], limit = 15) {
  const mine = new Set(owned.map((skill) => normalize(skill.trim())));
  const names = new Map<string, string>(), counts = new Map<string, number>();
  for (const job of jobs) for (const key of new Set(job.tech.map((skill) => { const id = normalize(skill.trim()); if (id && !names.has(id)) names.set(id, skill.trim()); return id; }))) {
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, count]) => ({ name: names.get(key)!, count, owned: mine.has(key) }));
}

/** Una hoja de cálculo ejecutaría como fórmula un texto que empiece por estos signos. */
const cell = (value: unknown) => { const text = String(value ?? ""); return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };
export function toCsv(jobs: Job[]): string {
  const rows = jobs.map((job) => [job.title, job.company, job.location, job.mode, job.source, job.status, job.score, job.salary || "", job.salary && job.salaryEstimated ? "Sí" : "", job.hourly, job.createdAt.slice(0, 10)]);
  return "\ufeff" + [["Título", "Empresa", "Ubicación", "Modalidad", "Fuente", "Estado", "Encaje", "Salario", "Salario estimado", "Salario por hora", "Añadida"], ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}

export const REMINDER_DAYS = 7;
export const daysSince = (iso: string | undefined, now = Date.now()) => (iso ? Math.max(0, Math.floor((now - Date.parse(iso)) / 86_400_000)) : null);

/** Días esperando respuesta: desde que aplicaste o desde la última vez que les escribiste. Solo en «Aplicado». */
export function waitingDays(status: Status, application?: { since?: string | null; followed_at?: string | null }, now = Date.now()): number | null {
  if (status !== "Aplicado") return null;
  const dates = [application?.since, application?.followed_at].filter((date): date is string => !!date);
  return dates.length ? Math.min(...dates.map((date) => daysSince(date, now)!)) : null;
}
export const isDue = (days: number | null) => days !== null && days >= REMINDER_DAYS;

/** El proceso de GitHub se corta a las dos horas; con diez minutos de margen, una ejecución abierta después ya no corre. */
export const RUN_LIMIT_MS = (2 * 60 + 10) * 60_000;
export const isRunning = (run: { status: string; started_at: string }, now = Date.now()) => run.status === "running" && now - Date.parse(run.started_at) < RUN_LIMIT_MS;
/** Una búsqueda pedida desde la web que en este tiempo nadie ha recogido ya no va a arrancar. */
export const QUEUE_LIMIT_MS = 15 * 60_000;
type Dated = { status: string; started_at: string };
export const isQueued = (run: Dated, now = Date.now()) => run.status === "queued" && now - Date.parse(run.started_at) < QUEUE_LIMIT_MS;
/** En cola o en marcha: no se puede lanzar otra y hay que seguirla. */
export const isActive = (run: Dated, now = Date.now()) => isQueued(run, now) || isRunning(run, now);

export type Progress = { phase: "portals" | "review" | "analyze"; done: number; total: number; found: number };
// Tramo de la barra que ocupa cada fase.
const SPANS = { portals: [0, 50], review: [50, 60], analyze: [60, 100] } as const;

/** Avance total de la búsqueda, de 0 a 100; null si todavía no se sabe. */
export function percent(progress?: Progress | null): number | null {
  if (!progress || !(progress.phase in SPANS)) return null;
  const [from, to] = SPANS[progress.phase], part = progress.total > 0 ? Math.min(1, Math.max(0, progress.done / progress.total)) : 0;
  return Math.round(from + (to - from) * part);
}

/** Pone delante la última ejecución del servidor. Lo que aquí sea más nuevo que ella ya no existe allí. */
export function mergeRuns<T extends { id: string; started_at: string }>(runs: T[], latest: T | null): T[] {
  if (!latest) return [];
  const at = Date.parse(latest.started_at);
  return [latest, ...runs.filter((run) => run.id !== latest.id && Date.parse(run.started_at) <= at)];
}

/** Avisos de una búsqueda que se enseñan. Los fallos al leer un portal son de depuración: quedan en `job_runs.errors`, sin salir en la web. */
export const shownErrors = (errors: unknown[] | null) => (errors || []).filter((error) => !/^[\w/ ]+: (búsqueda incompleta|0 ofertas)( \(.*\))?$/.test(String(error)));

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

/** Búsquedas seguidas sin poder leer un portal a partir de las que se avisa. */
export const BLOCKED_RUNS = 3;
const SITES: Record<string, string> = {
  InfoJobs: "https://www.infojobs.net", LinkedIn: "https://www.linkedin.com/jobs", Indeed: "https://es.indeed.com", TecnoEmpleo: "https://www.tecnoempleo.com",
  Himalayas: "https://himalayas.app/jobs", GetOnBoard: "https://www.getonbrd.com", Remotive: "https://remotive.com", Jooble: "https://es.jooble.org",
};
export type Blocked = { portal: string; runs: number; reason: string; link?: string };

/** Fallos de portal de una búsqueda, por nombre. «Nada nuevo» no es un fallo: el portal respondió. */
function failures(errors: unknown[] | null): Map<string, string> {
  const found = new Map<string, string>();
  for (const error of errors || []) {
    const match = /^([\w/ ]+): (?:búsqueda incompleta|0 ofertas) \((.+)\)$/.exec(String(error));
    if (!match || match[2].startsWith("nada nuevo")) continue;
    const name = match[1].split("/").pop()!;
    found.set(name.charAt(0).toUpperCase() + name.slice(1), match[2]);
  }
  return found;
}

/** Portales que llevan varias búsquedas seguidas fallando, hasta la última terminada. */
export function blockedPortals(runs: { status: string; started_at: string; stats: { new?: number } | null; errors: unknown[] | null }[]): Blocked[] {
  // Volver a analizar no lee portales: ni rompe la racha ni la alarga.
  const done = runs.filter((run) => run.status === "completed" && run.stats?.new !== undefined).sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at)).map((run) => failures(run.errors));
  return [...(done[0] || [])].map(([portal, reason]) => {
    const end = done.findIndex((run) => !run.has(portal));
    return { portal, reason, runs: end < 0 ? done.length : end, link: SITES[portal] };
  }).filter((item) => item.runs >= BLOCKED_RUNS);
}

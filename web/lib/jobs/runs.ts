/** El proceso de GitHub se corta a las dos horas; con diez minutos de margen, una ejecución abierta después ya no corre. */
export const RUN_LIMIT_MS = (2 * 60 + 10) * 60_000;
export const isRunning = (run: { status: string; started_at: string }, now = Date.now()) => run.status === "running" && now - Date.parse(run.started_at) < RUN_LIMIT_MS;

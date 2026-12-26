"use client";
import { plural, type Run, type Schedule } from "./data";

const HOURS = 3_600_000;
/** Una búsqueda dura como mucho dos horas; si sigue abierta después, es que se cortó. */
function state(run: Run) {
  if (run.status === "completed") return run.errors?.length ? "Terminada con avisos" : "Terminada";
  if (run.status === "failed") return "Fallida";
  return Date.now() - Date.parse(run.started_at) > 3 * HOURS ? "Interrumpida" : "En marcha";
}
const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const minutes = (run: Run) => (run.finished_at ? `${Math.max(1, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 60000))} min` : "");

export default function Runs({ runs, schedule, busy, onSearch }: { runs: Run[]; schedule: Schedule; busy: boolean; onSearch: () => void }) {
  return <>
    <div className="cv-panel next-run"><div><h2>{schedule?.enabled ? `Próxima búsqueda: ${when(schedule.next_run_at)}` : "La búsqueda automática está apagada"}</h2><p className="muted">Puede empezar unos minutos más tarde. Cada búsqueda suele durar entre 20 y 40 minutos.</p></div>
      <button className="button primary" disabled={busy} onClick={onSearch}>{busy ? "Iniciando…" : "Buscar ahora"}</button></div>
    {runs.length ? <div className="table-wrap"><table><thead><tr><th>Inicio</th><th>Resultado</th><th>Encontradas</th><th>Analizadas</th><th>Duración</th></tr></thead><tbody>{runs.map((run) => <tr key={run.id}>
      <td>{when(run.started_at)}</td><td>{state(run)}{!!run.errors?.length && <details><summary>{plural(run.errors.length, "aviso", "avisos")}</summary><ul>{run.errors.slice(0, 20).map((error, i) => <li key={i}>{String(error).slice(0, 300)}</li>)}</ul></details>}</td>
      <td>{run.stats?.found?.toLocaleString("es-ES") ?? ""}</td><td>{run.stats?.analyzed?.toLocaleString("es-ES") ?? ""}</td><td>{minutes(run)}</td></tr>)}</tbody></table></div>
      : <div className="placeholder">Aún no se ha hecho ninguna búsqueda.</div>}
  </>;
}

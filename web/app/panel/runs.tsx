"use client";
import { isActive, isQueued, isRunning, shownErrors } from "../../lib/jobs/runs";
import { plural, type Run, type Schedule } from "./data";

/** Una ejecución abierta más tiempo del que puede durar es que se cortó; una en cola demasiado tiempo, que no arrancó. */
function state(run: Run) {
  if (run.status === "completed") return shownErrors(run.errors).length ? "Terminada con avisos" : "Terminada";
  if (run.status === "failed") return "Fallida";
  if (run.status === "queued") return isQueued(run) ? "En cola" : "No llegó a arrancar";
  return isRunning(run) ? "En marcha" : "Interrumpida";
}
const when = (iso: string) => new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
// Una fila en marcha puede conservar el finished_at de antes.
const minutes = (run: Run) => (run.status !== "running" && run.finished_at ? `${Math.max(1, Math.round((Date.parse(run.finished_at) - Date.parse(run.started_at)) / 60000))} min` : "");

export default function Runs({ runs, schedule, busy, onSearch }: { runs: Run[]; schedule: Schedule; busy: boolean; onSearch: () => void }) {
  const active = runs.some((run) => isActive(run));
  return <>
    <div className="cv-panel next-run"><div><h2>{schedule?.enabled ? `Próxima búsqueda: ${when(schedule.next_run_at)}` : "La búsqueda automática está apagada"}</h2><p className="muted">Puede empezar unos minutos más tarde. Cada búsqueda suele durar entre 20 y 40 minutos.</p></div>
      <button className="button primary" disabled={busy || active} onClick={onSearch}>{active ? "Búsqueda en marcha" : busy ? "Iniciando…" : "Buscar ahora"}</button></div>
    {runs.length ? <div className="table-wrap"><table><thead><tr><th>Inicio</th><th>Resultado</th><th>Encontradas</th><th>Nuevas</th><th>Analizadas</th><th>Duración</th></tr></thead><tbody>{runs.map((run) => <tr key={run.id}>
      <td>{when(run.started_at)}</td><td>{state(run)}{!!shownErrors(run.errors).length && <details><summary>{plural(shownErrors(run.errors).length, "aviso", "avisos")}</summary><ul>{shownErrors(run.errors).slice(0, 20).map((error, i) => <li key={i}>{String(error).slice(0, 300)}</li>)}</ul></details>}</td>
      <td>{run.stats?.found?.toLocaleString("es-ES") ?? ""}</td><td>{run.stats?.new?.toLocaleString("es-ES") ?? ""}</td><td>{run.stats?.analyzed?.toLocaleString("es-ES") ?? ""}</td><td>{minutes(run)}</td></tr>)}</tbody></table></div>
      : <div className="placeholder">Aún no se ha hecho ninguna búsqueda.</div>}
  </>;
}

"use client";
import { percent, type Progress } from "../../lib/jobs/runs";
import { plural, type Run } from "./data";

const number = (value: number) => value.toLocaleString("es-ES");
const PHASES: Record<Progress["phase"], [string, (progress: Progress) => string]> = {
  portals: ["Buscando ofertas (paso 1 de 3)", (p) => `Portales: ${number(p.done)} de ${plural(p.total, "consulta", "consultas")} · ${plural(p.found, "oferta leída", "ofertas leídas")}`],
  review: ["Revisando ofertas (paso 2 de 3)", () => "Quitando las cerradas, repetidas, lejanas o de otro sector"],
  analyze: ["Analizando con la IA (paso 3 de 3)", (p) => `${number(p.done)} de ${plural(p.total, "oferta", "ofertas")}`],
};

function describe(run: Run): [string, string] {
  if (run.status === "queued") return ["Búsqueda lanzada", "Esperando a que arranque. Suele tardar menos de un minuto."];
  const progress = run.stats?.progress, phase = progress && PHASES[progress.phase];
  return phase ? [phase[0], phase[1](progress)] : ["Búsqueda en marcha", ""];
}

/** Aviso de la búsqueda activa. Los lectores de pantalla solo oyen el título, que cambia con cada fase. */
export default function RunProgress({ run }: { run?: Run }) {
  const [title, detail] = run ? describe(run) : ["", ""];
  const value = run?.status === "running" ? percent(run.stats?.progress) : null;
  const elapsed = run?.status === "running" ? Math.floor((Date.now() - Date.parse(run.started_at)) / 60000) : 0;
  return <div className={run ? "run-progress" : undefined}>
    <p role="status" className="run-title">{title}</p>
    {run && <>
      <p className="run-detail">{[detail, elapsed > 0 ? `lleva ${elapsed} min` : ""].filter(Boolean).join(" · ")}</p>
      <div className="run-bar" role="progressbar" aria-label="Progreso de la búsqueda" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined} data-unknown={value === null || undefined}><i style={value === null ? undefined : { width: `${value}%` }} /></div>
    </>}
  </div>;
}

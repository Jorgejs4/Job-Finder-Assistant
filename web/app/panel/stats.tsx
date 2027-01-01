"use client";
import { useMemo, useState } from "react";
import { countBy, median, skillDemand } from "../../lib/jobs/query";
import { responses } from "../../lib/jobs/responses";
import type { Job } from "../../lib/jobs/types";
import { euros, type Application } from "./data";
import { Choice } from "./offers";

type Bar = { name: string; count: number; note?: string; value?: string };
const SCOPES = [["30", "Últimos 30 días"], ["90", "Últimos 90 días"], ["0", "Todas las fechas"]] as [string, string][];

export default function Stats({ jobs, skills, applications, loading }: { jobs: Job[]; skills: string[] | null; applications: Record<string, Application>; loading: boolean }) {
  const [range, setRange] = useState("0");
  const data = useMemo(() => {
    const from = Number(range) ? new Date(Date.now() - Number(range) * 86_400_000).toISOString() : "";
    const scope = jobs.filter((job) => job.createdAt >= from), analyzed = scope.filter((job) => job.score !== null), real = scope.filter((job) => job.salary && !job.salaryEstimated && !job.hourly);
    const modes = countBy(scope, (job) => job.mode);
    return {
      total: scope.length, good: analyzed.filter((job) => job.score! >= 70).length, salary: median(real.map((job) => job.salary)), withSalary: real.length,
      demand: skillDemand(analyzed, skills || []), modes, sources: countBy(scope, (job) => job.source),
      pay: modes.map(({ name }) => { const values = real.filter((job) => job.mode === name).map((job) => job.salary); return { name, count: median(values), n: values.length }; }).filter((row) => row.n >= 5),
    };
  }, [jobs, skills, range]);
  if (!jobs.length) return <div className="placeholder">{loading ? "Cargando estadísticas…" : "Aún no hay ofertas que resumir."}</div>;
  const replies = responses(jobs, applications), rate = (rows: typeof replies.sources) => rows.map(({ name, sent, replied }) => ({ name, count: Math.round((replied / sent) * 100), value: `${replied} de ${sent}` }));
  const missing = data.demand.filter((skill) => !skill.owned).slice(0, 5);
  return <>
    <div className="list-head"><Choice label="Periodo" value={range} onChange={setRange} options={SCOPES} /></div>
    <div className="metrics">
      <div><span>Ofertas</span><b>{data.total.toLocaleString("es-ES")}</b></div>
      <div><span>Con encaje de 70 % o más</span><b>{data.good.toLocaleString("es-ES")}</b></div>
      <div><span>Salario habitual</span><b>{data.salary ? euros(data.salary) : "Sin datos"}</b><span>{data.withSalary > 0 && `Mediana de ${data.withSalary.toLocaleString("es-ES")} ofertas con sueldo publicado`}</span></div>
    </div>
    {replies.sources.length ? <div className="chart-pair"><Bars title="Respuestas por portal" unit="% con respuesta" rows={rate(replies.sources)} max={100} intro="Cuentan entrevistas, ofertas y rechazos. Todas las fechas." /><Bars title="Respuestas por puesto" unit="% con respuesta" rows={rate(replies.roles)} max={100} intro="Puesto de los que buscas, según Gemini." /></div>
      : <section className="cv-panel"><h2>Qué portales y puestos te responden</h2><p className="muted">Cuando marques una oferta como «Aplicado», aquí verás quién te contesta.</p></section>}
    <Bars title="Lo que más piden" unit="ofertas" rows={data.demand.map(({ name, count, owned }) => ({ name, count, note: skills ? (owned ? "En tu CV" : "No está en tu CV") : undefined }))}
      intro={skills ? (missing.length ? `Lo más pedido que no aparece en tu CV: ${missing.map((skill) => skill.name).join(", ")}.` : "Tu CV ya cubre lo que más se pide.") : "Confirma tu CV en Mi CV y te diremos qué te falta."} />
    <div className="chart-pair"><Bars title="Modalidad" unit="ofertas" rows={data.modes} /><Bars title="Fuente" unit="ofertas" rows={data.sources} /></div>
    {data.pay.length > 1 && <Bars title="Salario habitual por modalidad" unit="€" rows={data.pay} intro="Mediana de los sueldos publicados, sin contar los estimados." />}
  </>;
}

/** Barras horizontales con el valor escrito: se leen igual con lector de pantalla que a la vista. */
function Bars({ title, intro, rows, unit, max = Math.max(...rows.map((row) => row.count), 1) }: { title: string; intro?: string; rows: Bar[]; unit: string; max?: number }) {
  if (!rows.length) return null;
  return <section className="cv-panel"><h2>{title}</h2>{intro && <p className="muted">{intro}</p>}<ul className="bars">{rows.map((row) => <li key={row.name} title={`${row.name}: ${row.count.toLocaleString("es-ES")} ${unit}${row.note ? `. ${row.note}` : ""}`} data-off={row.note === "No está en tu CV" || undefined}>
    <span className="bar-name">{row.name}{row.note && <small>{row.note}</small>}</span><span className="bar-track"><i style={{ width: `${(row.count / max) * 100}%` }} /></span><b>{row.value ?? <>{row.count.toLocaleString("es-ES")}{unit === "€" && " €"}</>}</b></li>)}</ul></section>;
}

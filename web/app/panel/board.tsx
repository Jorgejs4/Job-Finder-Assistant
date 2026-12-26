"use client";
import { useState } from "react";
import { daysSince, REMINDER_DAYS } from "../../lib/jobs/query";
import { STATUSES, type Job, type Status } from "../../lib/jobs/types";
import { day, plural, type Application } from "./data";
import Detail from "./detail";
import { Choice } from "./offers";

type Props = { jobs: Job[]; loading: boolean; applications: Record<string, Application>; update: (job: Job, patch: { status?: Status; archived?: boolean; interview_at?: string | null }) => Promise<boolean>; goToOffers: () => void };

export default function Board({ jobs, loading, applications, update, goToOffers }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = jobs.filter((job) => job.status !== "Nuevo" && !job.archived), open = mine.find((job) => job.id === openId);
  const waiting = (job: Job) => job.status === "Aplicado" ? daysSince(applications[job.id]?.since ?? undefined) : null;
  const late = mine.filter((job) => (waiting(job) ?? 0) >= REMINDER_DAYS);
  if (open) return <div className="cv-panel detail-page"><Detail job={open} application={applications[open.id]} onClose={() => setOpenId(null)} onUpdate={(patch) => update(open, patch)} onArchive={() => { setOpenId(null); void update(open, { archived: true }); }} /></div>;
  if (!mine.length) return <div className="placeholder">{loading ? "Cargando candidaturas…" : <><h2>Aún no sigues ninguna oferta</h2><p>Cambia el estado de una oferta a «Interesado» o «Aplicado» y aparecerá aquí.</p><button className="button primary" onClick={goToOffers}>Ver mis ofertas</button></>}</div>;
  return <>
    {late.length > 0 && <div className="warning-box">{plural(late.length, "candidatura lleva", "candidaturas llevan")} {REMINDER_DAYS} días o más sin respuesta. Es buen momento para escribirles.</div>}
    <div className="board">{STATUSES.slice(1).map((status) => {
      const column = mine.filter((job) => job.status === status);
      return <section key={status} aria-label={status}><h2>{status} <small>{column.length}</small></h2>
        {column.map((job) => { const { since, interview_at } = applications[job.id] || {}, days = waiting(job); return <div className="ticket" key={job.id}>
          <button onClick={() => setOpenId(job.id)}><strong>{job.title}</strong><span>{job.company}</span></button>
          {job.closed && <small>Cerrada: ya no está en el portal</small>}
          {status === "Entrevista" && interview_at ? <small>{new Date(interview_at).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
            : since && <small className={days !== null && days >= REMINDER_DAYS ? "late" : undefined}>{days !== null ? (days ? `Sin respuesta desde hace ${plural(days, "día", "días")}` : "Aplicado hoy") : `Desde el ${day(since)}`}</small>}
          <Choice label={`Estado de ${job.title}`} value={job.status} onChange={(next) => void update(job, { status: next as Status })} options={STATUSES.map((name) => [name, name === "Nuevo" ? "Dejar de seguir" : name])} />
        </div>; })}
      </section>; })}</div>
  </>;
}

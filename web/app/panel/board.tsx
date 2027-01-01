"use client";
import { useState } from "react";
import { isDue, REMINDER_DAYS, waitingDays } from "../../lib/jobs/query";
import { STATUSES, type Job, type Status } from "../../lib/jobs/types";
import { day, plural, type Application, type Patch } from "./data";
import Detail from "./detail";
import { Choice } from "./offers";
import Replies from "./replies";

type Props = { jobs: Job[]; loading: boolean; applications: Record<string, Application>; update: (job: Job, patch: Patch) => Promise<boolean>; goToOffers: () => void };

export default function Board({ jobs, loading, applications, update, goToOffers }: Props) {
  const [openId, setOpenId] = useState<string | null>(null);
  const mine = jobs.filter((job) => job.status !== "Nuevo" && !job.archived), open = mine.find((job) => job.id === openId);
  const waiting = (job: Job) => waitingDays(job.status, applications[job.id]);
  const late = mine.filter((job) => isDue(waiting(job)));
  if (open) return <div className="cv-panel detail-page"><Detail key={open.id} job={open} application={applications[open.id]} onClose={() => setOpenId(null)} onUpdate={(patch) => update(open, patch)} onArchive={(reason) => { setOpenId(null); void update(open, { archived: true, reason }); }} /></div>;
  if (!mine.length) return <div className="placeholder">{loading ? "Cargando candidaturas…" : <><h2>Aún no sigues ninguna oferta</h2><p>Cambia el estado de una oferta a «Interesado» o «Aplicado» y aparecerá aquí.</p><button className="button primary" onClick={goToOffers}>Ver mis ofertas</button></>}</div>;
  return <>
    <Replies jobs={jobs} applications={applications} update={update} />
    {late.length > 0 && <div className="warning-box">{plural(late.length, "candidatura lleva", "candidaturas llevan")} {REMINDER_DAYS} días o más sin respuesta. Es buen momento para escribirles.</div>}
    <div className="board">{STATUSES.slice(1).map((status) => {
      const column = mine.filter((job) => job.status === status);
      return <section key={status} aria-label={status}><h2>{status} <small>{column.length}</small></h2>
        {column.map((job) => { const { since, followed_at, interview_at } = applications[job.id] || {}, days = waiting(job); return <div className="ticket" key={job.id}>
          <button onClick={() => setOpenId(job.id)}><strong>{job.title}</strong><span>{job.company}</span></button>
          {job.closed && <small>Cerrada: ya no está en el portal</small>}
          {status === "Entrevista" && interview_at ? <small>{new Date(interview_at).toLocaleString("es-ES", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
            : days !== null ? <small className={isDue(days) ? "late" : undefined}>{followed_at
              ? (days ? `Les escribiste hace ${plural(days, "día", "días")}` : "Les has escrito hoy")
              : (days ? `Sin respuesta desde hace ${plural(days, "día", "días")}` : "Aplicado hoy")}</small>
            : since && <small>Desde el {day(since)}</small>}
          {isDue(days) && <div><button className="link-button" onClick={() => void update(job, { followed: true })}>Ya les he escrito</button></div>}
          <Choice label={`Estado de ${job.title}`} value={job.status} onChange={(next) => void update(job, { status: next as Status })} options={STATUSES.map((name) => [name, name === "Nuevo" ? "Dejar de seguir" : name])} />
        </div>; })}
      </section>; })}</div>
  </>;
}

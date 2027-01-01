"use client";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import type { Discard } from "../../lib/jobs/discards";
import type { Range } from "../../lib/jobs/query";
import { toRequirements, type Requirement } from "../../lib/jobs/requirements";
import { DAILY, MIN_TODAY, pickToday, sentToday } from "../../lib/jobs/today";
import type { Job, Status } from "../../lib/jobs/types";
import { payText, plural, useOpenOffer, type Application, type Patch } from "./data";
import Detail, { applyLink, dropLabel, webLink } from "./detail";
import DiscardButton from "./discard";
import { Score } from "./offers";
import Requirements, { requirementsSummary } from "./requirements";

type Props = { jobs: Job[]; range: Range; loading: boolean; applications: Record<string, Application>; update: (job: Job, patch: Patch) => Promise<boolean>; goToOffers: () => void };
type Undo = { job: Job; text: string; patch: Patch };

export default function Today({ jobs, range, loading, applications, update, goToOffers }: Props) {
  const [openId, setOpenId] = useOpenOffer();
  const [undo, setUndo] = useState<Undo | null>(null);
  const picks = pickToday(jobs, range, applications), sent = sentToday(jobs, applications), open = jobs.find((job) => job.id === openId);
  async function change(job: Job, patch: Patch, text: string, back: Patch) {
    setUndo(null);
    if (await update(job, patch)) setUndo({ job: { ...job, ...patch } as Job, text, patch: back });
  }
  if (open) return <div className="cv-panel detail-page"><Detail key={open.id} job={open} application={applications[open.id]} onClose={() => setOpenId(null)} onUpdate={(patch) => update(open, patch)} onArchive={(reason) => { setOpenId(null); void update(open, { archived: !open.archived, reason }); }} /></div>;
  if (loading && !jobs.length) return <div className="placeholder">Cargando ofertas…</div>;
  return <>
    {undo && <p className="notice" role="status">{undo.text} <button className="link-button" onClick={() => { setUndo(null); void update(undo.job, undo.patch); }}>Deshacer</button></p>}
    {picks.length > 0 && <p className="today-lead">{sent ? `Hoy llevas ${plural(sent, "solicitada", "solicitadas")} de ${DAILY}.` : "Primero, las que marcaste como «Interesado»; después, las que mejor encajan contigo."}<span className="wide-only"> Tras cada búsqueda se crean solos el CV y la carta que falten; «Preparar solicitud» te deja el CV, la carta y el enlace en una pantalla. Enviarla es cosa tuya.</span></p>}
    {picks.map((job) => <Card key={job.id} job={job} onOpen={() => setOpenId(job.id)}
      onSent={() => void change(job, { status: "Aplicado" }, `«${job.title}» está en Candidaturas.`, { status: job.status as Status })}
      onDiscard={(reason) => void change(job, { archived: true, reason }, `«${job.title}» está en Archivadas.${reason ? " Las parecidas bajan puestos." : ""}`, { archived: false })} />)}
    {!picks.length && <div className="placeholder">{sent >= DAILY
      ? <><h2>Listo por hoy</h2><p>Has solicitado {sent}. Mañana salen las siguientes.</p></>
      : <><h2>No quedan ofertas que solicitar</h2><p>Aquí salen las abiertas con encaje de {MIN_TODAY} o más. La próxima búsqueda puede traer otras.</p></>}
      <button className="button primary" onClick={goToOffers}>Ver mis ofertas</button></div>}
  </>;
}

type Extra = { link?: string; requirements: Requirement[] | null };
function Card({ job, onOpen, onSent, onDiscard }: { job: Job; onOpen: () => void; onSent: () => void; onDiscard: (reason?: Discard) => void }) {
  const [extra, setExtra] = useState<Extra | null>(null), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    api<{ job: { canonical_url?: string; requirements?: unknown } }>(`/api/jobs/${job.id}`, { signal: controller.signal })
      .then((data) => setExtra({ link: webLink(data.job.canonical_url), requirements: toRequirements(data.job.requirements) }))
      .catch((e) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [job.id, attempt]);
  const place = job.location.toLowerCase().includes(job.mode.toLowerCase()) ? "" : job.mode;
  return <article className="cv-panel today-card" aria-label={job.title}>
    <header className="detail-head"><div><h2><button onClick={onOpen}>{job.title}</button></h2>
      <p>{[job.company || "Empresa sin indicar", job.location, place, payText(job), job.source].filter(Boolean).join(" · ")}</p></div><Score value={job.score} /></header>
    {error && <p className="error" role="alert">{error} <button className="link-button" onClick={() => setAttempt(attempt + 1)}>Reintentar</button></p>}
    {!extra && !error && <div className="skeleton" role="status" aria-label="Cargando la oferta"><i /><i /></div>}
    {extra && (extra.requirements ? <><p className="today-fit">{requirementsSummary(extra.requirements)}</p>{extra.requirements.length > 0 && <details><summary>Ver requisitos</summary><Requirements items={extra.requirements} /></details>}</>
      : <p className="muted">Sus requisitos se compararán con tu CV en la próxima búsqueda.</p>)}
    {job.drop && <p className="muted">{dropLabel(job.drop)}</p>}
    <div className="actions">
      <a className="button primary" href={applyLink(job.id)}>Preparar solicitud</a>
      {extra?.link && <a className="button secondary" href={extra.link} target="_blank" rel="noreferrer">Ver oferta original</a>}
      <button className="button secondary" onClick={onSent}>Ya la he solicitado</button>
      <DiscardButton onDiscard={onDiscard} />
    </div>
  </article>;
}

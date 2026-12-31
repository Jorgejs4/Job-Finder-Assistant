"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api, json } from "../../lib/api";
import type { Discard } from "../../lib/jobs/discards";
import { followUpMessage } from "../../lib/jobs/follow-up";
import { groupRequirements, toRequirements } from "../../lib/jobs/requirements";
import { isDue, waitingDays } from "../../lib/jobs/query";
import { STATUSES, type Job, type Status } from "../../lib/jobs/types";
import { euros, plural, type Application, type Patch } from "./data";
import DiscardButton from "./discard";
import { Choice, Score } from "./offers";
import Requirements, { requirementsSummary } from "./requirements";

type Question = { question?: string; answer?: string };
type Prep = { technical_questions?: Question[]; behavioral_questions?: Question[]; key_topics?: string[]; preparation_tips?: string[] };
type Extra = {
  description?: string; canonical_url?: string; advice?: string; letter?: string; experience?: number; requirements?: unknown; /** Lo que se parece el puesto a tu perfil, sin contar los requisitos. */ affinity?: number | null;
  interview?: Prep | null;
  company_profile?: { name?: string; industry?: string; size?: string; culture?: string; salary_range?: string; pros?: string[]; cons?: string[]; recommendation?: string } | null;
  projects?: { matching_projects?: string[]; missing_project_types?: string[]; project_advice?: string } | null;
};
type Props = { job: Job; application?: Application; onClose: () => void; onUpdate: (patch: Patch) => Promise<boolean>; onArchive: (reason?: Discard) => void };
/** Solo se enlaza a páginas web: el dato viene de portales externos. */
export const webLink = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);
/** Al Estudio; si aún no hay CV para la oferta, lo va creando. */
export const cvLink = (jobId: string, exists: boolean) => `/ofertas/${jobId}/cv${exists ? "" : "?crear"}`;
/** A la pantalla con todo lo que hace falta para solicitarla; crea lo que falte. */
export const applyLink = (jobId: string) => `/ofertas/${jobId}/solicitar?crear`;
export const dropLabel = ({ points, like, reason }: NonNullable<Job["drop"]>) => `Baja ${plural(points, "punto", "puntos")}: se parece a «${like}», que descartaste (${reason.toLowerCase()}).`;
const toLocalInput = (iso?: string | null) => { if (!iso) return ""; const date = new Date(iso); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };

export default function Detail({ job, application, onClose, onUpdate, onArchive }: Props) {
  const [extra, setExtra] = useState<Extra | null>(null), [documents, setDocuments] = useState(false), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    // Al recorrer la lista deprisa no se pide cada oferta por la que se pasa.
    const timer = setTimeout(() => api<{ job: Extra; hasDocuments: boolean }>(`/api/jobs/${job.id}`, { signal: controller.signal })
      .then((data) => { setExtra(data.job); setDocuments(data.hasDocuments); }).catch((e) => { if (!controller.signal.aborted) setError(e.message); }), 80);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [job.id, attempt]);

  const link = webLink(extra?.canonical_url), waiting = waitingDays(job.status, application), company = extra?.company_profile, projects = extra?.projects, requirements = toRequirements(extra?.requirements);
  const calendar = application?.interview_at && `/api/calendar?${new URLSearchParams({ title: job.title, company: job.company, link: link || "", start: application.interview_at })}`;
  const essential = requirements?.filter((item) => item.essential) ?? [], sendable = !job.closed && !job.archived && (job.status === "Nuevo" || job.status === "Interesado");
  return <article aria-label={job.title} onKeyDown={(e) => e.key === "Escape" && onClose()}>
    <button className="link-button back" onClick={onClose}>Volver a la lista</button>
    <header className="detail-head"><div><h2>{job.title}</h2><p>{job.company || "Empresa sin indicar"}</p></div><Score value={job.score} /></header>
    <div className="actions">
      {sendable && <a className="button primary" href={applyLink(job.id)}>Preparar solicitud</a>}
      <a className={`button ${sendable ? "secondary" : "primary"}`} href={cvLink(job.id, documents)}>{documents ? "Abrir CV" : "Crear CV"}</a>
      {link && <a className="button secondary" href={link} target="_blank" rel="noreferrer">Ver oferta original</a>}
      <Choice label="Estado" value={job.status} onChange={(status) => onUpdate({ status: status as Status })} options={STATUSES.map((name) => [name, name])} />
      {job.archived ? <button className="button secondary" onClick={() => onArchive()}>Desarchivar</button> : <DiscardButton onDiscard={onArchive} />}
    </div>
    {job.closed && <p className="notice" role="status">Esta oferta ya no está disponible en el portal.</p>}
    {isDue(waiting) && <FollowUp days={waiting!} message={followUpMessage(job.title, job.company)} onDone={() => void onUpdate({ followed: true })} />}
    {job.status === "Entrevista" && <div className="interview-date"><label className="field"><span>Fecha de la entrevista</span><input type="datetime-local" defaultValue={toLocalInput(application?.interview_at)} onBlur={(e) => { const value = e.target.value ? new Date(e.target.value).toISOString() : null; if (value !== (application?.interview_at ?? null)) void onUpdate({ interview_at: value }); }} /></label>{calendar && <a className="button secondary" href={calendar}>Añadir al calendario</a>}</div>}
    <dl className="facts">
      <Fact name="Ubicación">{job.location}</Fact><Fact name="Modalidad">{job.mode}</Fact>
      <Fact name="Salario">{job.salary > 0 && `${euros(job.salary)}${job.salaryMax ? ` – ${euros(job.salaryMax)}` : ""}${job.salaryEstimated ? " (estimado por la IA)" : ""}`}</Fact>
      <Fact name="Experiencia">{typeof extra?.experience === "number" && extra.experience >= 0 && (extra.experience ? `${extra.experience} ${extra.experience === 1 ? "año" : "años"}` : "No se pide")}</Fact><Fact name="Fuente">{job.source}</Fact>
    </dl>
    {job.tech.length > 0 && <div className="chips">{job.tech.map((name, i) => <span className="pill" key={i}>{name}</span>)}</div>}
    {error && <p className="error" role="alert">{error} <button className="link-button" onClick={() => setAttempt(attempt + 1)}>Reintentar</button></p>}
    {!extra && !error && <div className="skeleton" role="status" aria-label="Cargando la oferta"><i /><i /><i /><i /></div>}
    {extra && <>
      {requirements && <section><h3>¿Cumples los requisitos?</h3><p>{requirementsSummary(requirements)}</p>
        {typeof extra.affinity === "number" && <p className="muted">Encaje del {job.score! + (job.drop?.points ?? 0)} %: el puesto se parece un {extra.affinity} % a tu perfil{essential.length ? ` y cumples ${groupRequirements(essential).met.length} de ${plural(essential.length, "requisito imprescindible", "requisitos imprescindibles")}` : ""}.</p>}
        {job.drop && <p className="muted">{dropLabel(job.drop)}</p>}<Requirements items={requirements} /></section>}
      {extra.advice && <section><h3>Cómo presentarte</h3><p>{extra.advice}</p></section>}
      <section><h3>Descripción</h3><p>{extra.description || "El portal no publicó la descripción."}</p></section>
      <Interview key={job.id} jobId={job.id} saved={extra.interview} expanded={job.status === "Entrevista"} />
      {company && <Fold title="Sobre la empresa">
        <dl className="facts"><Fact name="Sector">{company.industry}</Fact><Fact name="Tamaño">{company.size}</Fact><Fact name="Salarios">{company.salary_range}</Fact></dl>
        {company.culture && <p>{company.culture}</p>}<List title="A favor" items={company.pros} /><List title="A tener en cuenta" items={company.cons} />{company.recommendation && <p>{company.recommendation}</p>}
        <p className="muted">Lo ha deducido la IA a partir de la oferta. Compruébalo antes de decidir.</p></Fold>}
      {projects && <Fold title="Tus proyectos para esta oferta"><List title="Los que encajan" items={projects.matching_projects} /><List title="Los que te faltan" items={projects.missing_project_types} />{projects.project_advice && <p>{projects.project_advice}</p>}</Fold>}
      {extra.letter && <Fold title="Carta anterior"><p>{extra.letter}</p></Fold>}
    </>}
  </article>;
}

function FollowUp({ days, message, onDone }: { days: number; message: string; onDone: () => void }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => { try { await navigator.clipboard.writeText(message); setCopied(true); } catch { setCopied(false); } };
  return <div className="warning-box">
    <p>Llevas {plural(days, "día", "días")} sin respuesta. Es buen momento para escribirles.</p>
    <div className="actions"><button className="button secondary" onClick={() => void copy()}>{copied ? "Copiado" : "Copiar mensaje"}</button><button className="button secondary" onClick={onDone}>Ya les he escrito</button></div>
    {copied === false && <><p className="old-text" role="alert">No se ha podido copiar. Selecciona el texto y cópialo tú:</p><p className="old-text">{message}</p></>}
  </div>;
}

function Interview({ jobId, saved, expanded }: { jobId: string; saved?: Prep | null; expanded: boolean }) {
  const [created, setCreated] = useState<Prep | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const prep = created ?? saved;
  // Cada oferta tiene su propio componente: una respuesta que llegue tarde no aparece en otra.
  async function create() {
    setBusy(true); setError("");
    try { setCreated((await api<{ interview: Prep }>(`/api/jobs/${jobId}/interview`, json("POST", {}))).interview); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const failed = error && <p className="error" role="alert">{error}</p>;
  const warning = <p className="muted">Las respuestas salen de tu CV. Repásalas antes de usarlas.</p>;
  if (!prep) return <section><h3>Preparar la entrevista</h3><p>Preguntas probables para esta oferta, con respuestas sugeridas.</p>{warning}{failed}
    <button className="button secondary" disabled={busy} onClick={() => void create()}>{busy ? "Creando…" : "Crear preguntas"}</button></section>;
  return <details open={expanded || !!created}><summary>Preparar la entrevista</summary>{warning}
    <Questions title="Preguntas técnicas" items={prep.technical_questions} /><Questions title="Preguntas sobre ti" items={prep.behavioral_questions} />
    <List title="Temas que repasar" items={prep.key_topics} /><List title="Consejos" items={prep.preparation_tips} />
    {failed}<button className="link-button" disabled={busy} onClick={() => void create()}>{busy ? "Creando…" : "Volver a crear"}</button></details>;
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (children ? <div><dt>{name}</dt><dd>{children}</dd></div> : null);
const Fold = ({ title, children }: { title: string; children: ReactNode }) => <details><summary>{title}</summary>{children}</details>;
const List = ({ title, items }: { title: string; items?: string[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4><ul>{items.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></> : null);
const Questions = ({ title, items }: { title: string; items?: Question[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4>{items.map((item, i) => <div className="question" key={i}><strong>{item.question}</strong><p>{item.answer}</p></div>)}</> : null);

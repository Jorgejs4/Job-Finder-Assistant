"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { STATUSES, type Job, type Status } from "../../lib/jobs/types";
import { euros, type Application } from "./data";
import { Choice, Score } from "./offers";

type Question = { question?: string; answer?: string };
type Extra = {
  description?: string; canonical_url?: string; advice?: string; letter?: string; experience?: number;
  interview?: { technical_questions?: Question[]; behavioral_questions?: Question[]; key_topics?: string[]; preparation_tips?: string[] } | null;
  company_profile?: { name?: string; industry?: string; size?: string; culture?: string; salary_range?: string; pros?: string[]; cons?: string[]; recommendation?: string } | null;
  projects?: { matching_projects?: string[]; missing_project_types?: string[]; project_advice?: string } | null;
};
type Props = { job: Job; application?: Application; onClose: () => void; onUpdate: (patch: { status?: Status; interview_at?: string | null }) => Promise<boolean>; onArchive: () => void };
/** Solo se enlaza a páginas web: el dato viene de portales externos. */
const webLink = (url?: string) => (url && /^https?:\/\//i.test(url) ? url : undefined);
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

  const link = webLink(extra?.canonical_url), interview = extra?.interview, company = extra?.company_profile, projects = extra?.projects;
  const calendar = application?.interview_at && `/api/calendar?${new URLSearchParams({ title: job.title, company: job.company, link: link || "", start: application.interview_at })}`;
  return <article aria-label={job.title} onKeyDown={(e) => e.key === "Escape" && onClose()}>
    <button className="link-button back" onClick={onClose}>Volver a la lista</button>
    <header className="detail-head"><div><h2>{job.title}</h2><p>{job.company || "Empresa sin indicar"}</p></div><Score value={job.score} /></header>
    <div className="actions">
      <a className="button primary" href={`/ofertas/${job.id}/cv`}>{documents ? "Abrir CV" : "Crear CV"}</a>
      {link && <a className="button secondary" href={link} target="_blank" rel="noreferrer">Ver oferta original</a>}
      <Choice label="Estado" value={job.status} onChange={(status) => onUpdate({ status: status as Status })} options={STATUSES.map((name) => [name, name])} />
      <button className="button secondary" onClick={onArchive}>{job.archived ? "Desarchivar" : "Archivar"}</button>
    </div>
    {job.closed && <p className="notice" role="status">Esta oferta ya no está disponible en el portal.</p>}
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
      {extra.advice && <section><h3>Cómo presentarte</h3><p>{extra.advice}</p></section>}
      <section><h3>Descripción</h3><p>{extra.description || "El portal no publicó la descripción."}</p></section>
      {interview && <Fold title="Preparar la entrevista">
        <Questions title="Preguntas técnicas" items={interview.technical_questions} /><Questions title="Preguntas sobre ti" items={interview.behavioral_questions} />
        <List title="Temas que repasar" items={interview.key_topics} /><List title="Consejos" items={interview.preparation_tips} /></Fold>}
      {company && <Fold title="Sobre la empresa">
        <dl className="facts"><Fact name="Sector">{company.industry}</Fact><Fact name="Tamaño">{company.size}</Fact><Fact name="Salarios">{company.salary_range}</Fact></dl>
        {company.culture && <p>{company.culture}</p>}<List title="A favor" items={company.pros} /><List title="A tener en cuenta" items={company.cons} />{company.recommendation && <p>{company.recommendation}</p>}
        <p className="muted">Lo ha deducido la IA a partir de la oferta. Compruébalo antes de decidir.</p></Fold>}
      {projects && <Fold title="Tus proyectos para esta oferta"><List title="Los que encajan" items={projects.matching_projects} /><List title="Los que te faltan" items={projects.missing_project_types} />{projects.project_advice && <p>{projects.project_advice}</p>}</Fold>}
      {extra.letter && <Fold title="Carta anterior"><p>{extra.letter}</p></Fold>}
    </>}
  </article>;
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (children ? <div><dt>{name}</dt><dd>{children}</dd></div> : null);
const Fold = ({ title, children }: { title: string; children: ReactNode }) => <details><summary>{title}</summary>{children}</details>;
const List = ({ title, items }: { title: string; items?: string[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4><ul>{items.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></> : null);
const Questions = ({ title, items }: { title: string; items?: Question[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4>{items.map((item, i) => <div className="question" key={i}><strong>{item.question}</strong><p>{item.answer}</p></div>)}</> : null);

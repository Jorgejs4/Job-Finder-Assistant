"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api, json } from "../../lib/api";
import type { Discard } from "../../lib/jobs/discards";
import type { CheckedFeedback } from "../../lib/cv/practice";
import type { CompanyResearch } from "../../lib/cv/types";
import { followUpMessage } from "../../lib/jobs/follow-up";
import { groupRequirements, toRequirements } from "../../lib/jobs/requirements";
import { isDue, waitingDays } from "../../lib/jobs/query";
import { STATUSES, type Job, type Status } from "../../lib/jobs/types";
import { TextArea } from "../fields";
import { payText, plural, type Application, type Patch } from "./data";
import DiscardButton from "./discard";
import { Choice, Score } from "./offers";
import Requirements, { requirementsSummary } from "./requirements";

type Question = { question?: string; answer?: string };
type Prep = { technical_questions?: Question[]; behavioral_questions?: Question[]; key_topics?: string[]; preparation_tips?: string[] };
type Extra = {
  description?: string; canonical_url?: string; advice?: string; letter?: string; experience?: number; summary?: string; requirements?: unknown; /** Lo que se parece el puesto a tu perfil, sin contar los requisitos. */ affinity?: number | null;
  interview?: Prep | null;
  research?: CompanyResearch | null;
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
      <Fact name="Salario">{payText(job, true)}</Fact>
      <Fact name="Experiencia">{typeof extra?.experience === "number" && extra.experience >= 0 && (extra.experience ? `${extra.experience} ${extra.experience === 1 ? "año" : "años"}` : "No se pide")}</Fact><Fact name="Fuente">{job.source}</Fact>
    </dl>
    {job.tech.length > 0 && <div className="chips">{job.tech.map((name, i) => <span className="pill" key={i}>{name}</span>)}</div>}
    {error && <p className="error" role="alert">{error} <button className="link-button" onClick={() => setAttempt(attempt + 1)}>Reintentar</button></p>}
    {!extra && !error && <div className="skeleton" role="status" aria-label="Cargando la oferta"><i /><i /><i /><i /></div>}
    {extra && <>
      {requirements && <section><h3>¿Cumples los requisitos?</h3><p>{requirementsSummary(requirements)}</p>
        {typeof extra.affinity === "number" && <p className="muted">Encaje del {job.score! + (job.drop?.points ?? 0)} %: el puesto se parece un {extra.affinity} % a tu perfil{essential.length ? ` y cumples ${groupRequirements(essential).met.length} de ${plural(essential.length, "requisito imprescindible", "requisitos imprescindibles")}` : ""}.</p>}
        {job.drop && <p className="muted">{dropLabel(job.drop)}</p>}<Requirements items={requirements} /></section>}
      <Summary jobId={job.id} saved={extra.summary} description={extra.description} link={link} />
      {extra.advice && <section><h3>Cómo presentarte</h3><p>{extra.advice}</p></section>}
      <Interview key={job.id} jobId={job.id} saved={extra.interview} expanded={job.status === "Entrevista"} />
      <Company key={`c${job.id}`} jobId={job.id} company={job.company} saved={extra.research} guess={company} />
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

/** El resumen sustituye a la descripción; sin él (o sin enlace a la oferta) se ve el texto del portal. */
function Summary({ jobId, saved, description, link }: { jobId: string; saved?: string; description?: string; link?: string }) {
  const [summary, setSummary] = useState(saved ?? ""), [busy, setBusy] = useState(!saved && !!description);
  useEffect(() => {
    if (saved || !description) return;
    const controller = new AbortController();
    api<{ summary: string }>(`/api/jobs/${jobId}/summary`, { ...json("POST", {}), signal: controller.signal })
      .then((data) => setSummary(data.summary)).catch(() => {}).finally(() => { if (!controller.signal.aborted) setBusy(false); });
    return () => controller.abort();
  }, [jobId, saved, description]);
  const full = <p>{description || "El portal no publicó la descripción."}</p>;
  if (busy) return <section><h3>Resumen de la oferta</h3><p className="muted" role="status">Resumiendo…</p></section>;
  if (!summary) return <section><h3>Descripción</h3>{full}</section>;
  return <section><h3>Resumen de la oferta</h3><p className="offer-summary">{summary}</p>{!link && description && <Fold title="Descripción completa">{full}</Fold>}</section>;
}

/** Una pregunta cada vez, sin ver la respuesta sugerida. Nada se guarda. */
function Practice({ jobId, questions, onClose }: { jobId: string; questions: string[]; onClose: () => void }) {
  const [at, setAt] = useState(0), [answer, setAnswer] = useState(""), [result, setResult] = useState<CheckedFeedback | null>(null);
  const [scores, setScores] = useState<number[]>([]), [busy, setBusy] = useState(false), [error, setError] = useState("");
  async function grade() {
    setBusy(true); setError("");
    try {
      const { feedback } = await api<{ feedback: CheckedFeedback }>(`/api/jobs/${jobId}/interview`, json("POST", { question: questions[at], answer }));
      setResult(feedback); setScores((all) => [...all, feedback.score]);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const next = () => { setAt(at + 1); setAnswer(""); setResult(null); setError(""); };
  if (at >= questions.length) return <div role="status"><h4>Entrevista terminada</h4>
    <p>{scores.length ? `Nota media: ${(scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1).replace(".", ",")} sobre 10, en ${plural(scores.length, "respuesta", "respuestas")}.` : "No has respondido ninguna pregunta."}</p>
    <button className="button secondary" onClick={onClose}>Ver las preguntas</button></div>;
  return <div className="question">
    <p className="muted">Pregunta {at + 1} de {questions.length}</p><strong>{questions[at]}</strong>
    <TextArea label="Tu respuesta" value={answer} onChange={setAnswer} placeholder="Escríbela o díctala con el teclado" />
    {result && <div role="status"><h4>Nota: {result.score} sobre 10</h4>
      <List title="Bien" items={result.good} /><List title="Mejora" items={result.improve} />
      <h4>Así podrías decirlo</h4><p>{result.better}</p>
      {result.claims.length > 0 && <p className="warning-box">Revisa antes de usarla: {result.claims.map((claim) => `«${claim.value}»`).join(", ")} no {result.claims.length === 1 ? "está" : "están"} en tu CV.</p>}</div>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions">
      {!result && <button className="button primary" disabled={busy || answer.trim().length < 2} onClick={() => void grade()}>{busy ? "Corrigiendo…" : "Corregir"}</button>}
      <button className="button secondary" disabled={busy} onClick={next}>{!result ? "Saltar" : at + 1 < questions.length ? "Siguiente" : "Ver resultado"}</button>
      <button className="link-button" disabled={busy} onClick={onClose}>Salir</button>
    </div>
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
  const [practising, setPractising] = useState(false);
  if (!prep) return <section><h3>Preparar la entrevista</h3><p>Preguntas probables para esta oferta, con respuestas sugeridas.</p>{warning}{failed}
    <button className="button secondary" disabled={busy} onClick={() => void create()}>{busy ? "Creando…" : "Crear preguntas"}</button></section>;
  return <details open={expanded || !!created}><summary>Preparar la entrevista</summary>
    {practising ? <Practice jobId={jobId} questions={[...(prep.technical_questions ?? []), ...(prep.behavioral_questions ?? [])].flatMap((item) => item.question ?? [])} onClose={() => setPractising(false)} />
      : <>{warning}<button className="button secondary" onClick={() => setPractising(true)}>Hacer entrevista simulada</button>
        <Questions title="Preguntas técnicas" items={prep.technical_questions} /><Questions title="Preguntas sobre ti" items={prep.behavioral_questions} />
        <List title="Temas que repasar" items={prep.key_topics} /><List title="Consejos" items={prep.preparation_tips} />
        {failed}<button className="link-button" disabled={busy} onClick={() => void create()}>{busy ? "Creando…" : "Volver a crear"}</button></>}</details>;
}

function Company({ jobId, company, saved, guess }: { jobId: string; company: string; saved?: CompanyResearch | null; guess: Extra["company_profile"] }) {
  const [found, setFound] = useState<CompanyResearch | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const research = found ?? saved, name = research?.name || company;
  async function search() {
    setBusy(true); setError("");
    try { setFound((await api<{ research: CompanyResearch }>(`/api/jobs/${jobId}/company`, json("POST", {}))).research); }
    catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const button = (label: string, style: string) => <button className={style} disabled={busy} onClick={() => void search()}>{busy ? "Buscando…" : label}</button>;
  const links: [string, string][] = [["Buscar su web", `https://www.google.com/search?q=${encodeURIComponent(name)}`], ["Ver en LinkedIn", `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(name)}`], ["Más noticias", `https://news.google.com/search?q=${encodeURIComponent(`"${name}"`)}&hl=es&gl=ES&ceid=ES:es`]];
  return <section><h3>Sobre la empresa</h3>
    {!research && <><p>A qué se dedica y noticias recientes, para preparar la carta y la entrevista.</p>{button("Buscar información", "button secondary")}</>}
    {error && <p className="error" role="alert">{error}</p>}
    {research && <>
      <p>{research.about || "La oferta no cuenta a qué se dedica."}</p>
      <h4>Noticias del último año</h4>
      {research.news === null ? <p className="muted">No se han podido consultar ahora. Prueba más tarde.</p>
        : research.news.length ? <><ul className="news">{research.news.map((item) => <li key={item.link}><a href={webLink(item.link)} target="_blank" rel="noreferrer">{item.title}</a> <span className="muted">{[item.source, item.date && new Date(item.date).toLocaleDateString("es-ES")].filter(Boolean).join(", ")}</span></li>)}</ul><p className="muted">Comprueba que hablan de esta empresa y no de otra con un nombre parecido.</p></>
          : <p className="muted">{research.name ? "No hay noticias que la nombren." : "La oferta no dice qué empresa es."}</p>}
      {button("Volver a buscar", "link-button")}</>}
    {name && <div className="actions">{links.map(([label, href]) => <a className="button secondary" key={label} href={href} target="_blank" rel="noreferrer">{label}</a>)}</div>}
    {guess && <Fold title="Estimación anterior de la IA">
      <dl className="facts"><Fact name="Sector">{guess.industry}</Fact><Fact name="Tamaño">{guess.size}</Fact><Fact name="Salarios">{guess.salary_range}</Fact></dl>
      {guess.culture && <p>{guess.culture}</p>}<List title="A favor" items={guess.pros} /><List title="A tener en cuenta" items={guess.cons} />{guess.recommendation && <p>{guess.recommendation}</p>}
      <p className="muted">Lo dedujo la IA a partir de la oferta. Compruébalo antes de decidir.</p></Fold>}
  </section>;
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (children ? <div><dt>{name}</dt><dd>{children}</dd></div> : null);
const Fold = ({ title, children }: { title: string; children: ReactNode }) => <details><summary>{title}</summary>{children}</details>;
const List = ({ title, items }: { title: string; items?: string[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4><ul>{items.map((item, i) => <li key={i}>{String(item)}</li>)}</ul></> : null);
const Questions = ({ title, items }: { title: string; items?: Question[] }) => (Array.isArray(items) && items.length ? <><h4>{title}</h4>{items.map((item, i) => <div className="question" key={i}><strong>{item.question}</strong><p>{item.answer}</p></div>)}</> : null);

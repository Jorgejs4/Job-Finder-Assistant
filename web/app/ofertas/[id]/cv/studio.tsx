"use client";
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { api, ApiError, json } from "../../../../lib/api";
import type { StudioData, StudioVersion } from "../../../../lib/cv/service";
import type { BaseCv, Claim, CvContent, Language, LetterContent } from "../../../../lib/cv/types";
import { TextArea } from "../../../fields";
import Shell from "../../../shell";
import { downloadPdf } from "../download";
import { afterSaving, canDownload, current, initialState, liveClaims, offerLanguage, removeClaim, studioReducer, versionsOf } from "./studio-state";

const KINDS = { cv: "CV", cover_letter: "Carta" } as const;
const ORIGINS = { gemini: "Generada", adjust: "Ajustada", edit: "Editada", restore: "Recuperada" } as const;

export default function Studio({ email, jobId }: { email: string; jobId: string }) {
  const [state, dispatch] = useReducer(studioReducer, initialState);
  const [language, setLanguage] = useState<Language>("es");
  const [instruction, setInstruction] = useState("");
  const [pasted, setPasted] = useState("");
  const [askOffer, setAskOffer] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [design, setDesign] = useState("clasico");
  useEffect(() => { setDesign(localStorage.getItem("cv-design") ?? "clasico"); }, []);
  const chooseDesign = (value: string) => { setDesign(value); localStorage.setItem("cv-design", value); };
  const url = `/api/jobs/${jobId}/documents`;
  const doc = current(state);
  const claims = liveClaims(state);
  const versions = versionsOf(state);
  const { data, busy, kind } = state;
  const unsaved = !!(state.drafts.cv || state.drafts.cover_letter);

  const run = async (task: string, action: () => Promise<void>) => {
    dispatch({ type: "started", task });
    try {
      await action();
    } catch (error) {
      if (error instanceof ApiError && error.code === "offer_text_required") setAskOffer(true);
      dispatch({ type: "failed", message: (error as Error).message });
    }
  };
  const send = async (body: object) => {
    const { document } = await api<{ document: StudioVersion }>(url, json("POST", { kind, ...body }));
    dispatch({ type: "saved", version: document });
    return document.id;
  };
  const saveEdit = () => send({ action: "edit", parentId: doc!.id, content: doc!.content });
  const load = () => run("load", async () => {
    const loaded = await api<StudioData>(url);
    dispatch({ type: "loaded", data: loaded });
    const chosen = loaded.versions[0]?.language ?? offerLanguage(loaded.offerText);
    setLanguage(chosen);
    // «Crear CV» llega con `?crear`: se quita de la dirección para que recargar no cree otro.
    const query = new URLSearchParams(window.location.search);
    if (query.has("carta")) dispatch({ type: "tab", kind: "cover_letter" });
    if (!query.has("crear")) return;
    window.history.replaceState(null, "", window.location.pathname);
    if (!loaded.base || loaded.versions.some((version) => version.kind === "cv")) return;
    dispatch({ type: "started", task: "generate" });
    await send({ action: "generate", kind: "cv", language: chosen });
  });
  useEffect(() => { void load(); }, [jobId]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const generate = () => run("generate", async () => {
    const body = { action: "generate", language, offerText: pasted.trim() || undefined };
    // Conserva la edición como versión antes de crear otra desde cero.
    if (doc?.dirty && !doc.outdated) await afterSaving(state, saveEdit, async () => { await send(body); });
    else await send(body);
    setAskOffer(false); setPasted("");
  });
  const adjust = () => run("adjust", () => afterSaving(state, saveEdit, async (parentId) => {
    await send({ action: "adjust", parentId, instruction });
    setInstruction("");
  }));
  const restore = (versionId: string) => run("restore", async () => {
    if (doc?.dirty && !doc.outdated) await afterSaving(state, saveEdit, async () => { await send({ action: "restore", versionId }); });
    else await send({ action: "restore", versionId });
  });
  const confirmFact = (claim: Claim) => run("fact", async () => {
    dispatch({ type: "loaded", data: await api<StudioData>(url, json("POST", { action: "confirm_fact", fact: { value: claim.value, context: claim.excerpt } })) });
  });
  const download = () => run("pdf", async () => {
    let id = doc!.id;
    if (doc!.untranslated) {
      id = await send({ action: "translate", parentId: id });
      dispatch({ type: "started", task: "pdf" });
    }
    await downloadPdf(id);
    dispatch({ type: "finished" });
  });

  const notes = (path: string) => claims.filter((c) => c.path === path).map((c) => <div className="claim" key={c.value} role="status">
    <span><b>{c.value}</b> no está en tu CV</span>
    <button className="link-button" disabled={!!busy} onClick={() => dispatch({ type: "edited", content: removeClaim(doc!.content, c) })}>Quitar</button>
    <button className="link-button" disabled={!!busy} onClick={() => confirmFact(c)}>Es real</button>
  </div>);
  const flagged = (path: string) => claims.some((c) => c.path === path);
  const edit = (content: CvContent | LetterContent) => dispatch({ type: "edited", content });

  return <Shell email={email} active={null}>
    <header className="topbar"><div><p className="eyebrow">{data ? data.job.company : "ESTUDIO DE CV"}</p><h1>{data ? data.job.title : "Estudio de CV"}</h1></div>
      {doc && <div className="actions">
        {doc.dirty && <><button className="button secondary" disabled={!!busy} onClick={() => dispatch({ type: "discarded" })}>Descartar</button>
          <button className="button primary" disabled={!!busy} onClick={() => run("save", async () => { await saveEdit(); })}>{busy === "save" ? "Guardando…" : "Guardar versión"}</button></>}
        <button className={`button ${doc.dirty ? "secondary" : "primary"}`} disabled={!canDownload(state)} aria-describedby="download-hint" onClick={download}>{busy === "pdf" ? (doc.untranslated ? "Traduciendo…" : "Creando PDF…") : doc.untranslated ? "Traducir y descargar PDF" : "Descargar PDF"}</button>
      </div>}
    </header>
    {state.error && <p className="error" role="alert">{state.error}{unsaved && " Tus cambios siguen aquí."}</p>}
    {!data && busy && <div className="placeholder">Cargando…</div>}
    {!data && !busy && <button className="button secondary" onClick={load}>Reintentar</button>}
    {data && !data.base && <div className="placeholder"><h2>Primero, confirma tu CV</h2><p>Lo usaremos como única fuente de datos.</p><a className="button primary" href="/mi-cv">Ir a Mi CV</a></div>}
    {data?.base && <>
      <div className="studio-bar">
        <div className="tabs" role="tablist">{(Object.keys(KINDS) as (keyof typeof KINDS)[]).map((k) => <button key={k} role="tab" aria-selected={kind === k} disabled={!!busy} onClick={() => { dispatch({ type: "tab", kind: k }); setShowVersions(false); }}>{KINDS[k]}</button>)}</div>
        <label className="inline-field">Idioma<select value={language} disabled={!!busy} onChange={(e) => setLanguage(e.target.value as Language)}><option value="es">Español</option><option value="en">Inglés</option></select></label>
        <button className={`button ${doc ? "secondary" : "primary"}`} disabled={!!busy} onClick={generate}>{busy === "generate" ? "Generando…" : doc ? "Generar de nuevo" : `Crear ${KINDS[kind]}`}</button>
        {kind === "cv" && <label className="inline-field">Diseño del PDF<select value={design} onChange={(e) => chooseDesign(e.target.value)}><option value="clasico">Clásico</option><option value="compacto">Compacto</option><option value="sobrio">Sobrio (sin foto)</option></select></label>}
        {versions.length > 0 && <button className="link-button" aria-expanded={showVersions} onClick={() => setShowVersions(!showVersions)}>Versiones ({versions.length})</button>}
      </div>
      {askOffer && <div className="cv-panel"><TextArea label="Descripción completa de la oferta" value={pasted} onChange={setPasted} placeholder="Pega aquí el texto de la oferta" />
        <button className="button primary" disabled={!!busy || pasted.trim().length < 200} onClick={generate}>Usar este texto</button> <span className="muted">Mínimo 200 caracteres ({pasted.trim().length})</span></div>}
      {showVersions && <ul className="cv-panel versions">{versions.map((v, i) => <li key={v.id}><span><b>Versión {v.version}</b> · {ORIGINS[v.origin]} · {new Date(v.created_at).toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}{v.instruction && <small>«{v.instruction}»</small>}</span>
        {i === 0 ? <span className="muted">Actual</span> : <button className="link-button" disabled={!!busy || v.outdated} onClick={() => restore(v.id)}>Recuperar</button>}</li>)}</ul>}
      {!doc && <div className="placeholder"><h2>{kind === "cv" ? "Un CV para esta oferta" : "Una carta para esta oferta"}</h2><p>Gemini usará solo lo que hay en tu CV. Podrás editarlo todo antes de descargarlo.</p></div>}
      {doc?.outdated && <p className="error" role="alert">Tu CV base ha cambiado y esta versión usa apartados que ya no existen. Genera el documento de nuevo.</p>}
      {doc?.outdated && <details className="cv-panel"><summary>Ver el texto anterior</summary><p className="old-text">{plainText(doc.content)}</p></details>}
      {doc && !doc.outdated && <>
        <p id="download-hint" className={claims.length ? "warning-box" : "muted"} role="status">{claims.length
          ? `${claims.length === 1 ? "Hay 1 dato" : `Hay ${claims.length} datos`} sin respaldo en tu CV. Quítalos o confirma que son reales para descargar.`
          : doc.dirty ? "Guarda la versión para poder descargarla."
          : doc.untranslated ? "Esta versión tiene datos en español. Se traducirán al descargarla." : data.job.tech.length || doc.missing_skills.length
            ? "Todas las cifras y tecnologías comprobadas están en tu CV. Lee el texto antes de enviarlo."
            : "Las cifras están en tu CV. No conocemos las tecnologías que pide la oferta: comprueba las que se mencionen."}</p>
        {doc.missing_skills.length > 0 && <div className="missing"><span>La oferta lo pide y no está en tu CV:</span>{doc.missing_skills.map((m) => <span className="pill" key={m}>{m}</span>)}</div>}
        <fieldset className="compare" disabled={!!busy}>
          <div className="compare-head"><span>Tu CV</span><span>Para esta oferta</span></div>
          {kind === "cv" ? <CvCompare base={data.base.content} cv={doc.content as CvContent} edit={edit} notes={notes} flagged={flagged} />
            : <LetterCompare base={data.base.content} letter={doc.content as LetterContent} edit={edit} notes={notes} flagged={flagged} />}
        </fieldset>
        <form className="cv-panel adjust" onSubmit={(e) => { e.preventDefault(); void adjust(); }}>
          <TextArea label="Pide un cambio" value={instruction} onChange={setInstruction} placeholder="Más corto, destaca Python…" />
          <button className="button primary" disabled={!!busy || !instruction.trim() || instruction.length > 2000}>{busy === "adjust" ? "Ajustando…" : "Ajustar"}</button>
        </form></>}
    </>}
  </Shell>;
}

const plainText = (content: CvContent | LetterContent) => ("paragraphs" in content ? content.paragraphs : [
  content.summary,
  ...content.experience.map((e) => [`${e.role} · ${e.company}`, ...e.bullets.map((b) => `- ${b}`)].join("\n")),
  ...content.projects.map((p) => `${p.name}: ${p.description}`),
]).join("\n\n");

type CompareProps = { base: BaseCv; notes: (path: string) => ReactNode; flagged: (path: string) => boolean };
const Row = ({ title, left, children }: { title: string; left: ReactNode; children: ReactNode }) =>
  <section className="compare-row"><h2>{title}</h2><div className="original">{left}</div><div>{children}</div></section>;

function CvCompare({ base, cv, edit, notes, flagged }: CompareProps & { cv: CvContent; edit: (cv: CvContent) => void }) {
  const bullets = (id: string, change: (b: string[]) => string[]) => edit({ ...cv, experience: cv.experience.map((e) => (e.id === id ? { ...e, bullets: change(e.bullets) } : e)) });
  return <>
    <Row title="Perfil" left={<p>{base.summary || "Sin resumen"}</p>}>
      <TextArea hideLabel label="Perfil" value={cv.summary} invalid={flagged("summary")} onChange={(summary) => edit({ ...cv, summary })} />{notes("summary")}
    </Row>
    {cv.experience.map((e) => <Row key={e.id} title={`${e.role}${e.company ? ` · ${e.company}` : ""}`} left={<ul>{base.experience.find((x) => x.id === e.id)?.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>}>
      {e.bullets.map((b, i) => { const path = `experience.${e.id}.bullets.${i}`; return <div className="bullet-edit" key={i}><div><TextArea hideLabel label={`${e.role}, punto ${i + 1}`} value={b} invalid={flagged(path)} onChange={(v) => bullets(e.id, (all) => all.map((x, j) => (j === i ? v : x)))} />{notes(path)}</div>
        <button type="button" className="icon-button" aria-label={`Quitar punto ${i + 1} de ${e.role}`} onClick={() => bullets(e.id, (all) => all.filter((_, j) => j !== i))}>×</button></div>; })}
      <button type="button" className="link-button" onClick={() => bullets(e.id, (all) => [...all, ""])}>Añadir punto</button>{" "}
      <button type="button" className="link-button" onClick={() => edit({ ...cv, experience: cv.experience.filter((x) => x.id !== e.id) })}>Quitar experiencia</button>
    </Row>)}
    <Row title="Habilidades" left={base.skills.map((g, i) => <p key={i}><b>{g.category}</b> {g.items.join(", ")}</p>)}>
      {cv.skills.map((g, i) => <div key={i} className="chips"><b>{g.category}</b>{g.items.map((item) => <button type="button" className="pill" key={item} aria-label={`Quitar ${item}`} onClick={() => edit({ ...cv, skills: cv.skills.map((x, j) => (j === i ? { ...x, items: x.items.filter((y) => y !== item) } : x)).filter((x) => x.items.length) })}>{item} ×</button>)}</div>)}
    </Row>
    {cv.projects.map((p) => <Row key={p.id} title={p.name} left={<><p>{base.projects.find((x) => x.id === p.id)?.description}</p>{p.why && <p className="muted">Repo elegido porque: {p.why}</p>}</>}>
      <TextArea hideLabel label={p.name} value={p.description} invalid={flagged(`projects.${p.id}.description`)} onChange={(description) => edit({ ...cv, projects: cv.projects.map((x) => (x.id === p.id ? { ...x, description } : x)) })} />{notes(`projects.${p.id}.description`)}
      <button type="button" className="link-button" onClick={() => edit({ ...cv, projects: cv.projects.filter((x) => x.id !== p.id) })}>Quitar proyecto</button>
    </Row>)}
    <Row title="Formación" left={base.education.map((e) => <p key={e.id}>{e.degree} · {e.institution}</p>)}>{cv.education.map((e) => <p key={e.id}>{e.degree} · {e.institution} · {e.year}</p>)}</Row>
  </>;
}

function LetterCompare({ base, letter, edit, notes, flagged }: CompareProps & { letter: LetterContent; edit: (letter: LetterContent) => void }) {
  return <Row title="Carta" left={<><p>{base.summary}</p>{base.experience.map((e) => <div key={e.id}><b>{e.role} · {e.company}</b><ul>{e.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul></div>)}</>}>
    {letter.paragraphs.map((p, i) => <div key={i}><TextArea hideLabel label={`Párrafo ${i + 1}`} value={p} invalid={flagged(`paragraphs.${i}`)} onChange={(v) => edit({ ...letter, paragraphs: letter.paragraphs.map((x, j) => (j === i ? v : x)) })} />{notes(`paragraphs.${i}`)}
      {letter.paragraphs.length > 1 && <button type="button" className="link-button" onClick={() => edit({ ...letter, paragraphs: letter.paragraphs.filter((_, j) => j !== i) })}>Quitar párrafo</button>}</div>)}
  </Row>;
}

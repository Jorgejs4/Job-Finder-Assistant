"use client";
import { useCallback, useEffect, useState } from "react";
import { api, json } from "../../../../lib/api";
import type { StudioData, StudioVersion } from "../../../../lib/cv/service";
import type { DocKind, LetterContent } from "../../../../lib/cv/types";
import { applyEmail, mailLink } from "../../../../lib/jobs/contact";
import type { Status } from "../../../../lib/jobs/types";
import Answers from "../../../panel/answers";
import { webLink } from "../../../panel/detail";
import Shell from "../../../shell";
import { offerLanguage } from "../cv/studio-state";
import { downloadPdf } from "../download";

type Offer = { link?: string; status: Status };
const KINDS = [["cv", "CV"], ["cover_letter", "Carta"]] as const;
const latest = (data: StudioData, kind: DocKind) => data.versions.find((version) => version.kind === kind);

/** Todo lo que hace falta para solicitar una oferta, en una pantalla. La envías tú en el portal. */
export default function Apply({ email, jobId }: { email: string; jobId: string }) {
  const [data, setData] = useState<StudioData | null>(null), [offer, setOffer] = useState<Offer | null>(null);
  const [busy, setBusy] = useState<Partial<Record<DocKind, string>>>({}), [errors, setErrors] = useState<Partial<Record<DocKind, string>>>({});
  const [error, setError] = useState(""), [asking, setAsking] = useState(false), [saving, setSaving] = useState(false), [before, setBefore] = useState<Status | null>(null), [copied, setCopied] = useState<boolean | null>(null);
  const url = `/api/jobs/${jobId}/documents`, visited = `solicitar:${jobId}`;

  const run = useCallback(async (kind: DocKind, task: string, action: () => Promise<StudioVersion | void>) => {
    setBusy((all) => ({ ...all, [kind]: task })); setErrors((all) => ({ ...all, [kind]: "" }));
    try {
      const version = await action();
      if (version) setData((current) => current && { ...current, versions: [version, ...current.versions] });
    } catch (e) { setErrors((all) => ({ ...all, [kind]: (e as Error).message })); }
    setBusy((all) => ({ ...all, [kind]: undefined }));
  }, []);
  const create = useCallback((kind: DocKind, loaded: StudioData) => run(kind, "Creando…", async () =>
    (await api<{ document: StudioVersion }>(url, json("POST", { action: "generate", kind, language: loaded.versions[0]?.language ?? offerLanguage(loaded.offerText) }))).document), [run, url]);
  const load = useCallback(async () => {
    setError("");
    try {
      const [loaded, { job }] = await Promise.all([api<StudioData>(url), api<{ job: { canonical_url?: string; status: Status } }>(`/api/jobs/${jobId}`)]);
      setData(loaded); setOffer({ link: webLink(job.canonical_url), status: job.status });
      // «Preparar solicitud» llega con `?crear`: se quita de la dirección para que recargar no gaste otra vez.
      if (!new URLSearchParams(window.location.search).has("crear")) return;
      window.history.replaceState(null, "", window.location.pathname);
      if (loaded.base) for (const [kind] of KINDS) if (!latest(loaded, kind)) void create(kind, loaded);
    } catch (e) { setError((e as Error).message); }
  }, [url, jobId, create]);
  useEffect(() => { void load(); }, [load]);

  // Al volver del portal se pregunta. Se guarda en la pestaña: en el móvil puede recargarse mientras no la miras.
  useEffect(() => {
    const back = () => { if (!document.hidden && sessionStorage.getItem(visited)) setAsking(true); };
    back();
    document.addEventListener("visibilitychange", back); window.addEventListener("focus", back);
    return () => { document.removeEventListener("visibilitychange", back); window.removeEventListener("focus", back); };
  }, [visited]);
  const answer = () => { sessionStorage.removeItem(visited); setAsking(false); };
  async function mark(status: Status) {
    setSaving(true); setError("");
    try {
      await api(`/api/jobs/${jobId}`, json("PATCH", { status }));
      setBefore(status === "Aplicado" ? offer!.status : null); setOffer((current) => current && { ...current, status }); answer();
    } catch (e) { setError((e as Error).message); }
    setSaving(false);
  }

  const download = (kind: DocKind, doc: StudioVersion) => run(kind, doc.untranslated ? "Traduciendo…" : "Creando PDF…", async () => {
    const ready = doc.untranslated ? (await api<{ document: StudioVersion }>(url, json("POST", { action: "translate", kind, parentId: doc.id }))).document : doc;
    await downloadPdf(ready.id);
    if (ready !== doc) return ready;
  });
  const copy = async (letter: LetterContent) => { try { await navigator.clipboard.writeText(letter.paragraphs.join("\n\n")); setCopied(true); } catch { setCopied(false); } };
  const pending = offer && (offer.status === "Nuevo" || offer.status === "Interesado");
  const contact = data && applyEmail(data.offerText), letter = data && latest(data, "cover_letter");

  return <Shell email={email} active="today">
    <header className="topbar"><div><p className="eyebrow">{data?.job.company || "PREPARAR SOLICITUD"}</p><h1>{data?.job.title || "Preparar solicitud"}</h1></div></header>
    {error && <p className="error" role="alert">{error} {!data && <button className="link-button" onClick={() => void load()}>Reintentar</button>}</p>}
    {!data && !error && <div className="placeholder">Cargando…</div>}
    {data && !data.base && <div className="placeholder"><h2>Primero, confirma tu CV</h2><p>Lo usaremos como única fuente de datos.</p><a className="button primary" href="/mi-cv">Ir a Mi CV</a></div>}
    {data?.base && offer && <article className="apply">
      {asking && pending && <div className="warning-box" role="alertdialog" aria-label="¿La has enviado?"><strong>¿La has enviado?</strong>
        <div className="actions"><button className="button primary" disabled={saving} onClick={() => void mark("Aplicado")}>{saving ? "Guardando…" : "Sí, enviada"}</button><button className="button secondary" disabled={saving} onClick={answer}>Todavía no</button></div></div>}
      {!pending && <div className="notice" role="status">Está en Candidaturas como «{offer.status}». {before && <button className="link-button" disabled={saving} onClick={() => void mark(before)}>Deshacer</button>} <a className="link-button" href="/?tab=today">Ir a la siguiente</a></div>}
      {KINDS.map(([kind, name]) => {
        const doc = latest(data, kind), task = busy[kind], studio = `/ofertas/${jobId}/cv${kind === "cv" ? "" : "?carta"}`;
        return <section className="cv-panel" key={kind} aria-busy={!!task}><h2>{name}</h2>
          {errors[kind] && <p className="error" role="alert">{errors[kind]}</p>}
          {!doc ? <p className="muted">{task ? "Gemini lo está escribiendo con lo que hay en tu CV. Tarda menos de un minuto." : "Todavía no existe para esta oferta."}</p>
            : doc.outdated ? <p className="muted">Tu CV ha cambiado. Hay que crearlo de nuevo.</p>
            : doc.claims.length ? <p className="warning-box">{doc.claims.length === 1 ? "Hay 1 dato" : `Hay ${doc.claims.length} datos`} sin respaldo en tu CV: {doc.claims.map((claim) => claim.value).join(", ")}. Ábrelo para quitarlos o confirmar que son reales.</p>
            : kind === "cover_letter" ? <details><summary>Leer la carta</summary><p className="old-text">{(doc.content as LetterContent).paragraphs.join("\n\n")}</p></details>
            : <p className="muted">Listo. Léelo antes de enviarlo.</p>}
          <div className="actions">
            {!doc || doc.outdated ? <button className="button secondary" disabled={!!task} onClick={() => void create(kind, data)}>{task || `Crear ${name}`}</button>
              : doc.claims.length === 0 && <button className="button secondary" disabled={!!task} onClick={() => void download(kind, doc)}>{task || "Descargar PDF"}</button>}
            {doc && !doc.outdated && doc.claims.length === 0 && kind === "cover_letter" && <button className="button secondary" onClick={() => void copy(doc.content as LetterContent)}>{copied ? "Copiada" : "Copiar texto"}</button>}
            {(doc || errors[kind]) && <a className="link-button" href={studio}>{doc ? "Ver y editar" : "Abrir el Estudio"}</a>}
          </div>
          {kind === "cover_letter" && copied === false && <p className="error" role="alert">No se ha podido copiar. Abre «Leer la carta» y cópiala tú.</p>}</section>;
      })}
      <div className="cv-panel"><Answers jobId={jobId} /></div>
      <section className="cv-panel"><h2>Enviarla</h2><p className="muted">Se abre en el portal. La envías tú; cuando vuelvas, te preguntaremos si la has enviado.</p>
        <div className="actions">{offer.link && <a className="button primary" href={offer.link} target="_blank" rel="noreferrer" onClick={() => sessionStorage.setItem(visited, "1")}>Abrir la oferta</a>}
          {pending && <button className="button secondary" disabled={saving} onClick={() => void mark("Aplicado")}>Ya la he enviado</button>}</div>
        {contact && letter && !letter.outdated && letter.claims.length === 0 && <><p className="muted">La oferta pide escribir a {contact}. Se abre en tu correo con la carta escrita: adjunta el CV y envíalo tú. Si tu programa corta el texto, usa «Copiar texto».</p>
          <div className="actions"><a className="button secondary" href={mailLink(contact, `Candidatura: ${data.job.title}`, (letter.content as LetterContent).paragraphs)} onClick={() => sessionStorage.setItem(visited, "1")}>Preparar correo</a></div></>}</section>
    </article>}
  </Shell>;
}

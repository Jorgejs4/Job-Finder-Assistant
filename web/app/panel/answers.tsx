"use client";
import { useEffect, useState } from "react";
import { api, json } from "../../lib/api";
import type { CheckedAnswer } from "../../lib/cv/answers";
import { TextArea } from "../fields";

type Data = { answers: CheckedAnswer[] };

/** Borradores para el formulario de solicitud. Cada oferta tiene su estado: una respuesta tardía no aparece en otra. */
export default function Answers({ jobId }: { jobId: string }) {
  return <Drafts key={jobId} jobId={jobId} />;
}

function Drafts({ jobId }: { jobId: string }) {
  const url = `/api/jobs/${jobId}/answers`;
  const [items, setItems] = useState<CheckedAnswer[] | null>(null), [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"" | "usual" | "one">(""), [error, setError] = useState(""), [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState<{ question: string; ok: boolean } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); setError("");
    // Al recorrer la lista deprisa no se pide cada oferta por la que se pasa.
    const timer = setTimeout(() => api<Data>(url, { signal: controller.signal })
      .then((data) => setItems(data.answers)).catch((e) => { if (!controller.signal.aborted) setError(e.message); }), 80);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [url, attempt]);

  async function create(asked?: string) {
    setBusy(asked ? "one" : "usual"); setError(""); setCopied(null);
    try {
      setItems((await api<Data>(url, json("POST", { question: asked }))).answers);
      if (asked) setQuestion("");
    } catch (e) { setError((e as Error).message); }
    setBusy("");
  }
  async function copy(item: CheckedAnswer) {
    try { await navigator.clipboard.writeText(item.answer); setCopied({ question: item.question, ok: true }); }
    catch { setCopied({ question: item.question, ok: false }); }
  }

  const failed = error && <p className="error" role="alert">{error}{!items && <> <button className="link-button" onClick={() => setAttempt(attempt + 1)}>Reintentar</button></>}</p>;
  if (!items) return <section><h3>Respuestas para el formulario</h3>{failed || <p className="muted" role="status">Cargando…</p>}</section>;
  const warning = <p className="muted">Salen de tu CV. Completa lo que va entre corchetes y repásalas antes de enviarlas.</p>;
  return <section><h3>Respuestas para el formulario</h3>
    {!items.length && <p>Borradores para las preguntas que suelen hacer al solicitar.</p>}
    {warning}
    {items.map((item) => <div className="question" key={item.question}>
      <strong>{item.question}</strong><p>{item.answer}</p>
      {item.claims.length > 0 && <p className="warning-box">Revisa antes de usarla: {item.claims.map((claim) => `«${claim.value}»`).join(", ")} no {item.claims.length === 1 ? "está" : "están"} en tu CV.</p>}
      <button className="link-button" onClick={() => void copy(item)}>{copied?.question === item.question && copied.ok ? "Copiado" : "Copiar"}</button>
      {copied?.question === item.question && !copied.ok && <p className="old-text" role="alert">No se ha podido copiar. Selecciona el texto y cópialo tú.</p>}
    </div>)}
    {failed}
    {!items.length && <button className="button secondary" disabled={!!busy} onClick={() => void create()}>{busy === "usual" ? "Creando…" : "Crear respuestas"}</button>}
    <TextArea label="Otra pregunta del formulario" value={question} onChange={setQuestion} placeholder="Pega aquí la pregunta" />
    <div className="actions">
      <button className="button secondary" disabled={!!busy || question.trim().length < 5} onClick={() => void create(question.trim())}>{busy === "one" ? "Creando…" : "Responder"}</button>
      {items.length > 0 && <button className="link-button" disabled={!!busy} onClick={() => void create()}>{busy === "usual" ? "Creando…" : "Volver a crear"}</button>}
    </div>
  </section>;
}

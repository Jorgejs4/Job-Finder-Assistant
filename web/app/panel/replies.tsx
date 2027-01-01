"use client";
import { useEffect, useState } from "react";
import { askGmail, companyMails, loadGoogle } from "../../lib/gmail";
import { NEXT, repliesFor, waitingReply, type Reply } from "../../lib/jobs/replies";
import type { Job, Status } from "../../lib/jobs/types";
import { day, plural, type Application, type Patch } from "./data";

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const DISMISSED = "gmail-descartados";
const MONTHS_3 = 90 * 86_400_000;
const key = ({ job, mail }: Reply) => `${job.id}:${mail.id}`;

type Props = { jobs: Job[]; applications: Record<string, Application>; update: (job: Job, patch: Patch) => Promise<boolean> };

export default function Replies({ jobs, applications, update }: Props) {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [found, setFound] = useState<Reply[] | null>(null);
  const waiting = waitingReply(jobs);
  useEffect(() => { if (CLIENT_ID) loadGoogle(() => setReady(true), () => setError("No se pudo cargar Google. Recarga la página.")); }, []);
  if (!CLIENT_ID || (!waiting.length && !found)) return null;

  async function search() {
    setBusy(true); setError(""); setFound(null);
    try {
      const token = await askGmail(CLIENT_ID!);
      const seen: string[] = JSON.parse(localStorage.getItem(DISMISSED) || "[]"), replies: Reply[] = [];
      // De una en una: Gmail limita las peticiones por segundo.
      for (const job of waiting) {
        const since = Date.parse(applications[job.id]?.since || "") || Date.now() - MONTHS_3;
        replies.push(...repliesFor(job, (await companyMails(token, job.company, since)).filter((mail) => !seen.includes(`${job.id}:${mail.id}`))));
      }
      setFound(replies);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  function dismiss(reply: Reply) {
    localStorage.setItem(DISMISSED, JSON.stringify([...JSON.parse(localStorage.getItem(DISMISSED) || "[]"), key(reply)]));
    setFound((all) => all && all.filter((item) => item !== reply));
  }
  // Al cambiar la fase, los demás correos de esa candidatura ya no cuentan.
  async function accept({ job }: Reply, status: Status) { if (await update(job, { status })) setFound((all) => all && all.filter((item) => item.job.id !== job.id)); }

  return <section className="cv-panel settings-form" aria-label="Respuestas en Gmail">
    <div className="actions"><button className="button secondary" disabled={!ready || busy} onClick={() => void search()}>{busy ? "Leyendo tu correo…" : "Buscar respuestas en Gmail"}</button></div>
    <p className="muted">Solo lee. El correo se revisa en este dispositivo, sin IA, y no se guarda. Tú decides cada cambio.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {found && !found.length && <p role="status">No hay respuestas nuevas de {plural(waiting.length, "empresa", "empresas")}.</p>}
    {found?.map((item) => <article key={key(item)} aria-label={item.job.title}>
      <p><strong>{item.job.title}</strong> · {item.job.company}: {item.status ? <>{item.job.status} → <strong>{item.status}</strong></> : "correo sin clasificar"}</p>
      <p className="muted">{day(new Date(item.mail.date).toISOString())} · {item.mail.from.replace(/<.*>/, "").trim() || item.mail.from} · <a href={`https://mail.google.com/mail/u/0/#all/${item.mail.id}`} target="_blank" rel="noreferrer">{item.mail.subject || "(sin asunto)"}</a></p>
      <div className="actions">
        {NEXT[item.job.status]?.map((status) => <button key={status} className={`button ${status === item.status ? "primary" : "secondary"}`} onClick={() => void accept(item, status)}>Pasar a {status}</button>)}
        <button className="button secondary" onClick={() => dismiss(item)}>No es esto</button></div>
    </article>)}
  </section>;
}

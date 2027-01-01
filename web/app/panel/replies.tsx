"use client";
import { useEffect, useState } from "react";
import { api, json } from "../../lib/api";
import { askGmail, companyMails, loadGoogle } from "../../lib/gmail";
import { MAX_MAILS, mentions, propose, toSend, waitingReply, type Mail, type Proposal } from "../../lib/jobs/replies";
import type { Job, Status } from "../../lib/jobs/types";
import { day, plural, type Application, type Patch } from "./data";

const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
const DISMISSED = "gmail-descartados";
const MONTHS_3 = 90 * 86_400_000;
const key = ({ job, mail }: Proposal) => `${job.id}:${mail.id}`;

type Props = { jobs: Job[]; applications: Record<string, Application>; update: (job: Job, patch: Patch) => Promise<boolean> };

export default function Replies({ jobs, applications, update }: Props) {
  const [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [found, setFound] = useState<Proposal[] | null>(null);
  const waiting = waitingReply(jobs);
  useEffect(() => { if (CLIENT_ID) loadGoogle(() => setReady(true), () => setError("No se pudo cargar Google. Recarga la página.")); }, []);
  if (!CLIENT_ID || (!waiting.length && !found)) return null;

  async function search() {
    setBusy(true); setError(""); setFound(null);
    try {
      const token = await askGmail(CLIENT_ID!);
      const seen: string[] = JSON.parse(localStorage.getItem(DISMISSED) || "[]"), candidates: { job: Job; mails: Mail[] }[] = [];
      // De una en una: Gmail limita las peticiones por segundo.
      for (const job of waiting) {
        const since = Date.parse(applications[job.id]?.since || "") || Date.now() - MONTHS_3;
        const mails = (await companyMails(token, job.company, since)).filter((mail) => !seen.includes(`${job.id}:${mail.id}`) && mentions(job, mail));
        if (mails.length) candidates.push({ job, mails: mails.sort((a, b) => b.date - a.date).slice(0, 3) });
      }
      // Una sola llamada a Gemini por búsqueda.
      const send = candidates.flatMap(({ job, mails }) => mails.map((mail) => toSend(job, mail))).slice(0, MAX_MAILS);
      const { statuses } = send.length ? await api<{ statuses: Record<string, Status | null> }>("/api/replies", json("POST", { mails: send })) : { statuses: {} };
      const proposals = candidates.map(({ job, mails }) => propose(job, mails, statuses)).filter((item) => item !== null);
      setFound(proposals);
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  const drop = (proposal: Proposal) => setFound((all) => all && all.filter((item) => item !== proposal));
  function dismiss(proposal: Proposal) {
    localStorage.setItem(DISMISSED, JSON.stringify([...JSON.parse(localStorage.getItem(DISMISSED) || "[]"), key(proposal)]));
    drop(proposal);
  }
  async function accept(proposal: Proposal, status: Status) { if (await update(proposal.job, { status })) drop(proposal); }

  return <section className="cv-panel settings-form" aria-label="Respuestas en Gmail">
    <div className="actions"><button className="button secondary" disabled={!ready || busy} onClick={() => void search()}>{busy ? "Leyendo tu correo…" : "Buscar respuestas en Gmail"}</button></div>
    <p className="muted">Solo lee. De los correos que nombran a tus empresas, un extracto se envía a Gemini para clasificarlo; no se guarda. Tú decides cada cambio.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {found && !found.length && <p role="status">No hay respuestas nuevas de {plural(waiting.length, "empresa", "empresas")}.</p>}
    {found?.map((item) => <article key={key(item)} aria-label={item.job.title}>
      <p><strong>{item.job.title}</strong> · {item.job.company}: {item.job.status} → <strong>{item.status}</strong></p>
      <p className="muted">{day(new Date(item.mail.date).toISOString())} · {item.mail.from.replace(/<.*>/, "").trim() || item.mail.from} · <a href={`https://mail.google.com/mail/u/0/#all/${item.mail.id}`} target="_blank" rel="noreferrer">{item.mail.subject || "(sin asunto)"}</a></p>
      <div className="actions"><button className="button primary" onClick={() => void accept(item, item.status)}>Pasar a {item.status}</button><button className="button secondary" onClick={() => dismiss(item)}>No es esto</button></div>
    </article>)}
  </section>;
}

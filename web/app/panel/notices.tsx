"use client";
import { useCallback, useEffect, useState } from "react";
import { api, json } from "../../lib/api";

type State = { configured: boolean; connected: boolean; min_score: number; link: string | null };
const SCORES = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

export default function Notices() {
  const [state, setState] = useState<State | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const load = useCallback(() => { setError(""); api<State>("/api/telegram").then(setState).catch((e) => setError(e.message)); }, []);
  useEffect(load, [load]);
  async function send(body: { action: "connect" | "disconnect" | "min_score"; value?: number }) {
    setBusy(true); setError("");
    try {
      const saved = await api<Pick<State, "connected" | "min_score">>("/api/telegram", json("POST", body));
      setState((current) => current && { ...current, ...saved });
    } catch (e) { setError((e as Error).message); }
    setBusy(false);
  }
  return <section className="cv-panel settings-form" aria-label="Avisos en Telegram">
    <h2>Avisos en Telegram</h2>
    {error && <p className="error" role="alert">{error} {!state && <button className="link-button" onClick={load}>Reintentar</button>}</p>}
    {!state ? !error && <p className="muted" role="status">Cargando…</p>
      : state.connected ? <>
        <p>Como mucho una vez al día, después de una búsqueda, recibirás las ofertas nuevas con un encaje de {state.min_score} o más y las candidaturas que toca reclamar.</p>
        <div className="actions">
          <label className="inline-field">Encaje mínimo <select value={state.min_score} disabled={busy} onChange={(e) => void send({ action: "min_score", value: Number(e.target.value) })}>
            {[...new Set([...SCORES, state.min_score])].sort((a, b) => a - b).map((score) => <option key={score} value={score}>{score}</option>)}
          </select></label>
          <button className="button secondary" disabled={busy} onClick={() => void send({ action: "disconnect" })}>Desactivar avisos</button>
        </div>
      </> : !state.configured ? <p className="muted">Falta la clave del bot en el servidor. Los pasos están en el README de la web.</p>
      : <>
        <p>Recibe en Telegram las ofertas nuevas que encajan contigo y un recordatorio de las candidaturas pendientes.</p>
        <ol>
          <li>{state.link ? <a className="button secondary" href={state.link} target="_blank" rel="noreferrer">Abrir el bot</a> : <>Telegram no responde. <button className="link-button" onClick={load}>Reintentar</button></>}<p className="muted">Pulsa Iniciar (Start) en el chat que se abre.</p></li>
          <li><button className="button primary" disabled={busy} onClick={() => void send({ action: "connect" })}>{busy ? "Comprobando…" : "Ya he pulsado Iniciar"}</button></li>
        </ol>
      </>}
  </section>;
}

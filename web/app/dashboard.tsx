"use client";
import { useEffect, useRef, useState } from "react";
import { api, json } from "../lib/api";
import Board from "./panel/board";
import { plural, usePanel, type Run } from "./panel/data";
import Learn from "./panel/learn";
import Offers from "./panel/offers";
import PasteOffer from "./panel/paste";
import RunProgress from "./panel/progress";
import Runs from "./panel/runs";
import Settings from "./panel/settings";
import Stats from "./panel/stats";
import Today from "./panel/today";
import { isActive } from "../lib/jobs/runs";
import Shell, { isTab, tabLabels, type Tab } from "./shell";

type Refilter = { archived: number; restored: number; reasons: { name: string; count: number }[] };

export default function Dashboard({ email, initialTab }: { email: string; initialTab?: string }) {
  const [tab, setTab] = useState<Tab>(isTab(initialTab) ? initialTab : "active");
  const [message, setMessage] = useState(""), [busy, setBusy] = useState(false), [plan, setPlan] = useState<Refilter | null>(null);
  const [search, setSearch] = useState(""), [pasting, setPasting] = useState(false);
  const { jobs, setInternships, panel, setPanel, active, addRun, finished, loading, checking, setOpened, range, error, setError, reload, update } = usePanel();

  // La respuesta sale arriba: tras pulsar un botón de más abajo hay que llevarla a la vista.
  const feedback = useRef<HTMLDivElement>(null), [answered, setAnswered] = useState(0);
  useEffect(() => { if (answered) feedback.current?.scrollIntoView({ block: "nearest" }); }, [answered]);

  function open(next: Tab, words = "") { setTab(next); setSearch(words); setMessage(""); setError(""); setPlan(null); setPasting(false); if (next !== tab) window.history.pushState(null, "", next === "active" ? "/" : `/?tab=${next}`); }
  // El botón atrás vuelve a la pestaña anterior.
  useEffect(() => {
    const back = () => { const name = new URLSearchParams(window.location.search).get("tab"); setTab(isTab(name) ? name : "active"); setSearch(""); setMessage(""); setError(""); setPlan(null); setPasting(false); };
    window.addEventListener("popstate", back);
    return () => window.removeEventListener("popstate", back);
  }, [setError]);
  async function run<T>(task: () => Promise<T>, done: (result: T) => void) {
    setBusy(true); setMessage(""); setError("");
    try { done(await task()); } catch (e) { setError((e as Error).message); }
    setBusy(false); setAnswered((times) => times + 1);
  }
  const launch = (action: "search" | "reanalyze") => run(() => api<{ run: Run }>("/api/workflows", json("POST", { action })), (result) => addRun(result.run));
  useEffect(() => {
    if (!finished) return;
    const count = finished.stats?.new;
    if (finished.status === "completed") setMessage(count === undefined ? "Búsqueda terminada." : `Búsqueda terminada: ${count ? plural(count, "oferta nueva", "ofertas nuevas") : "sin ofertas nuevas"}.`);
    else setError(finished.status === "queued" ? "La búsqueda no ha llegado a arrancar. Prueba a lanzarla otra vez." : "La búsqueda ha fallado. Mira el motivo en Búsquedas.");
  }, [finished, setError]);
  const refilter = (apply: boolean) => run(() => api<Refilter>("/api/jobs/refilter", json("POST", { apply })), (result) => {
    if (!apply && result.archived + result.restored > 0) { setPlan(result); return; }
    setPlan(null);
    setMessage(apply ? `Listo: ${plural(result.archived, "oferta archivada", "ofertas archivadas")} y ${plural(result.restored, "recuperada", "recuperadas")}.` : "Tus ofertas ya cumplen los filtros. No hay nada que cambiar.");
    if (apply) void reload();
  });

  const shared = { jobs, loading, applications: panel?.applications || {}, update };
  const pending = !panel && <div className="placeholder">{error ? "No se ha podido cargar." : "Cargando…"}</div>;
  return <Shell email={email} active={tab} onTab={open}>
    <header className="topbar"><h1>{tabLabels[tab]}</h1>{tab === "active" && <div className="actions">
      <button className="button secondary" aria-expanded={pasting} onClick={() => setPasting(!pasting)}>Pegar oferta</button>
      <button className="button secondary" disabled={busy || active || !panel} onClick={() => launch("search")}>{busy || active ? "Buscando…" : "Buscar ahora"}</button>
    </div>}{tab === "unanalyzed" && <button className="button primary" disabled={busy || active} onClick={() => launch("reanalyze")}>Analizar ofertas</button>}</header>
    {tab === "active" && pasting && <PasteOffer onClose={() => setPasting(false)} />}
    <div className="feedback" ref={feedback}>
    <RunProgress run={panel?.runs.find((item) => isActive(item))} />
    {error && <p className="error" role="alert">{error} {!panel && <button className="link-button" onClick={() => void reload()}>Reintentar</button>}</p>}
    {message && <p className="notice" role="status">{message}</p>}
    {plan && <div className="warning-box" role="alertdialog" aria-label="Confirmar filtrado"><strong>Se archivarán {plural(plan.archived, "oferta", "ofertas")} y se recuperarán {plan.restored.toLocaleString("es-ES")}.</strong>
      {plan.reasons.length > 0 && <ul>{plan.reasons.map(({ name, count }) => <li key={name}>{name}: {count.toLocaleString("es-ES")}</li>)}</ul>}
      <p>No se toca lo que archivaste a mano ni tus candidaturas. Puedes desarchivar cualquiera después.</p>
      <div className="actions"><button className="button primary" disabled={busy} onClick={() => refilter(true)}>{busy ? "Aplicando…" : "Aplicar filtro"}</button><button className="button secondary" disabled={busy} onClick={() => setPlan(null)}>Cancelar</button></div></div>}
    </div>
    {(tab === "active" || tab === "unanalyzed" || tab === "archived") && <Offers key={tab} view={tab} range={range} checking={checking} onOpen={setOpened} onInternships={(show) => void setInternships(show)} search={search} {...shared} />}
    {tab === "today" && (pending || <Today range={range} {...shared} goToOffers={() => open("active")} />)}
    {tab === "applications" && <Board {...shared} goToOffers={() => open("active")} />}
    {tab === "stats" && <Stats jobs={jobs} skills={panel?.skills ?? null} applications={panel?.applications ?? {}} loading={loading} />}
    {tab === "learn" && <Learn onOffers={(words) => open("active", words)} />}
    {tab === "runs" && (pending || <Runs runs={panel!.runs} schedule={panel!.schedule} busy={busy} onSearch={() => launch("search")} />)}
    {tab === "settings" && (pending || <Settings workflow={panel!.workflow} schedule={panel!.schedule} busy={busy} onSaved={(workflow, schedule) => setPanel((p) => p && { ...p, workflow, schedule })} onRefilter={() => refilter(false)} onReanalyze={() => launch("reanalyze")} />)}
  </Shell>;
}

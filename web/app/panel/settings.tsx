"use client";
import { useState } from "react";
import { api, json } from "../../lib/api";
import { workflowConfigSchema, type WorkflowConfig } from "../../lib/workflow-config";
import type { Schedule } from "./data";

type Props = { workflow: Record<string, unknown>; schedule: Schedule; onSaved: (workflow: WorkflowConfig, schedule: Schedule) => void; onRefilter: () => void; onReanalyze: () => void; busy: boolean };
const defaults = workflowConfigSchema.parse({});
const list = (text: FormDataEntryValue | null) => String(text || "").split(",").map((item) => item.trim()).filter(Boolean);

export default function Settings({ workflow, schedule, onSaved, onRefilter, onReanalyze, busy }: Props) {
  const current = { ...defaults, ...workflow } as WorkflowConfig;
  const [saving, setSaving] = useState(false), [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget), number = (name: string) => Number(form.get(name)), optional = (name: string) => (form.get(name) ? number(name) : null);
    const parsed = workflowConfigSchema.safeParse({
      locations: list(form.get("locations")), jobspy_sites: list(form.get("jobspy_sites")), years_of_experience: number("years_of_experience"), min_offer_experience: optional("min_offer_experience"), max_offer_experience: optional("max_offer_experience"), min_salary: number("min_salary") || null,
      max_jobs_per_scraper: number("max_jobs_per_scraper"), max_gemini_jobs: number("max_gemini_jobs"), schedule_time: form.get("schedule_time"), frequency_hours: number("frequency_hours"),
      use_jobspy: form.has("use_jobspy"), headless: form.has("headless"), workers: number("workers"), rate_limit_seconds: number("rate_limit_seconds"), reanalysis_limit: number("reanalysis_limit"), reanalysis_workers: number("reanalysis_workers"),
    });
    if (!parsed.success) { setMessage({ text: parsed.error.issues[0].message, ok: false }); return; }
    setSaving(true); setMessage(null);
    try {
      const saved = await api<{ workflow: WorkflowConfig; schedule: Schedule }>("/api/profile", json("PATCH", { workflow: parsed.data, enabled: form.has("enabled") }));
      onSaved(saved.workflow, saved.schedule); setMessage({ text: "Configuración guardada. «Mis ofertas» ya la usa y la próxima búsqueda también.", ok: true });
    } catch (e) { setMessage({ text: (e as Error).message, ok: false }); }
    setSaving(false);
  }
  const Num = ({ name, label, max, min = 0, step = 1, help }: { name: keyof WorkflowConfig; label: string; max: number; min?: number; step?: number; help?: string }) =>
    <label className="field"><span>{label}</span><input name={name} type="number" required min={min} max={max} step={step} defaultValue={Number(current[name] ?? 0)} />{help && <small>{help}</small>}</label>;
  return <>
    <form className="cv-panel settings-form" onSubmit={save} key={JSON.stringify(workflow) + schedule?.enabled}>
      <h2>Qué buscar</h2>
      <label className="field"><span>Ubicaciones, separadas por comas</span><input name="locations" required defaultValue={current.locations.join(", ")} /><small>Añade «Remoto» para buscar también trabajo a distancia.</small></label>
      <div className="field-row">{Num({ name: "years_of_experience", label: "Tus años de experiencia", max: 60, help: "Si lo cambias, la IA volverá a analizar tus ofertas y gastará cuota." })}{Num({ name: "min_salary", label: "Salario mínimo anual (€)", max: 2_000_000, step: 500, help: "0 si no quieres mínimo. Cambiarlo también repite el análisis." })}</div>
      <div className="field-row">{([["min_offer_experience", "Mínimo de años que pide la oferta"], ["max_offer_experience", "Máximo de años que pide la oferta"]] as const).map(([name, label]) =>
        <label className="field" key={name}><span>{label}</span><input name={name} type="number" min={0} max={20} step={1} placeholder="Sin límite" defaultValue={current[name] ?? ""} /></label>)}</div>
      <small className="muted">Déjalos vacíos si no quieres límite. Las ofertas que no dicen cuántos años piden se muestran siempre.</small>
      <h2>Cuándo buscar</h2>
      <label className="check"><input type="checkbox" name="enabled" defaultChecked={schedule?.enabled !== false} /> Buscar automáticamente</label>
      <div className="field-row"><label className="field"><span>Primera búsqueda del día (hora UTC)</span><input name="schedule_time" type="time" required defaultValue={current.schedule_time} /><small>En España, súmale 1 hora en invierno y 2 en verano.</small></label>{Num({ name: "frequency_hours", label: "Repetir cada (horas)", min: 1, max: 168 })}</div>
      <details><summary>Ajustes avanzados</summary>
        <div className="field-row">{Num({ name: "max_jobs_per_scraper", label: "Máximo de ofertas por portal", min: 1, max: 2000 })}{Num({ name: "max_gemini_jobs", label: "Máximo que analiza la IA", max: 2000, help: "0 para analizarlas todas." })}{Num({ name: "rate_limit_seconds", label: "Segundos entre llamadas a la IA", max: 600, step: 0.5 })}</div>
        <div className="field-row">{Num({ name: "workers", label: "Análisis a la vez", min: 1, max: 20 })}{Num({ name: "reanalysis_workers", label: "Reanálisis a la vez", min: 1, max: 20 })}{Num({ name: "reanalysis_limit", label: "Máximo por reanálisis", max: 2000, help: "0 para todas." })}</div>
        <label className="check"><input type="checkbox" name="use_jobspy" defaultChecked={current.use_jobspy} /> Buscar también en los portales de JobSpy</label>
        <label className="field"><span>Portales de JobSpy, separados por comas</span><input name="jobspy_sites" required defaultValue={current.jobspy_sites.join(", ")} /></label>
        <label className="check"><input type="checkbox" name="headless" defaultChecked={current.headless} /> Usar navegador en segundo plano para los portales que lo necesitan</label>
      </details>
      {message && <p className={message.ok ? "notice" : "error"} role={message.ok ? "status" : "alert"}>{message.text}</p>}
      <button className="button primary" disabled={saving}>{saving ? "Guardando…" : "Guardar configuración"}</button>
    </form>
    <section className="cv-panel tasks"><h2>Revisar las ofertas que ya tienes</h2>
      <div><p><strong>Filtrar por ubicación y encaje</strong><br />Archiva las que quedan fuera de tus ubicaciones o encajan menos del 10 %, y recupera las que ahora sí encajan. Antes verás cuántas cambian.</p><button className="button secondary" disabled={busy} onClick={onRefilter}>Filtrar ofertas</button></div>
      <div><p><strong>Volver a analizar con la IA</strong><br />Recalcula el encaje de las ofertas activas que han cambiado o están sin analizar. Gasta cuota de Gemini.</p><button className="button secondary" disabled={busy} onClick={onReanalyze}>Analizar ofertas</button></div>
    </section>
  </>;
}

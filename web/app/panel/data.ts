"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, json } from "../../lib/api";
import { workflowConfigSchema } from "../../lib/workflow-config";
import type { State } from "../../lib/jobs/availability";
import { PARTS } from "../../lib/jobs/paging";
import { isActive, mergeRuns, type Progress } from "../../lib/jobs/runs";
import { isStale, toCheck, type Range } from "../../lib/jobs/query";
import type { Job, Status } from "../../lib/jobs/types";

export type Application = { since?: string | null; interview_at?: string | null; followed_at?: string | null };
export type Patch = { status?: Status; archived?: boolean; interview_at?: string | null; followed?: true };
export type Run = { id: string; status: string; started_at: string; finished_at: string | null; stats: { found?: number; cached?: number; analyzed?: number; new?: number; progress?: Progress } | null; errors: unknown[] | null };
export type Schedule = { next_run_at: string; enabled: boolean } | null;
export type Panel = { workflow: Record<string, unknown>; applications: Record<string, Application>; schedule: Schedule; runs: Run[]; skills: string[] | null };

const MAX_CHECKS = 60;
const POLL_ACTIVE_MS = 5_000, POLL_IDLE_MS = 60_000;

const loadJobs = async () => (await Promise.all(Array.from({ length: PARTS }, (_, part) => api<{ jobs: Job[] }>(`/api/jobs?part=${part}`)))).flatMap((part) => part.jobs);

/** Descarga las ofertas una vez; a partir de ahí filtrar y ordenar es instantáneo. */
export function usePanel() {
  const [jobs, setJobs] = useState<Job[]>([]), [panel, setPanel] = useState<Panel | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [loaded] = await Promise.all([loadJobs(), api<Panel>("/api/panel").then(setPanel)]);
      setJobs(loaded);
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  // La búsqueda se sigue sola, también las automáticas: cada poco mientras hay una activa y de vez en cuando si no.
  const active = !!panel?.runs.some((run) => isActive(run));
  const launches = useRef(0);
  useEffect(() => {
    let timer = 0, alive = true, asking = false;
    const next = () => { window.clearTimeout(timer); if (alive) timer = window.setTimeout(poll, active ? POLL_ACTIVE_MS : POLL_IDLE_MS); };
    async function poll() {
      window.clearTimeout(timer);
      if (asking) return;
      if (!document.hidden) {
        asking = true;
        const before = launches.current;
        try {
          const { run, schedule } = await api<{ run: Run | null; schedule: Schedule }>("/api/workflows");
          // Una respuesta pedida antes de lanzar una búsqueda ya está vieja.
          if (alive && before === launches.current) setPanel((p) => p && { ...p, schedule, runs: mergeRuns(p.runs, run) });
        } catch { /* Se vuelve a intentar en la siguiente. */ }
        asking = false;
      }
      next();
    }
    next();
    document.addEventListener("visibilitychange", poll);
    return () => { alive = false; window.clearTimeout(timer); document.removeEventListener("visibilitychange", poll); };
  }, [active]);

  const addRun = useCallback((run: Run) => { launches.current++; setPanel((p) => p && { ...p, runs: mergeRuns(p.runs, run) }); }, []);

  /** La ejecución que se estaba siguiendo y acaba de terminar, para avisar y traer las ofertas nuevas sin vaciar la lista. */
  const watched = useRef<string | null>(null), [finished, setFinished] = useState<Run | null>(null);
  useEffect(() => {
    if (!panel) return;
    const done = panel.runs.find((run) => run.id === watched.current && !isActive(run));
    watched.current = panel.runs.find((run) => isActive(run))?.id ?? null;
    if (!done) return;
    setFinished(done);
    if (done.status !== "queued") loadJobs().then(setJobs).catch(() => {});
  }, [panel]);

  /** Aplica el cambio al momento y lo deshace si el servidor lo rechaza. */
  const update = useCallback(async (job: Job, patch: Patch) => {
    const { interview_at, followed, ...fields } = patch;
    const next = { ...job, ...fields, ...(patch.archived !== undefined && { archiveReason: patch.archived ? "Archivado manualmente" : "" }) };
    const swap = (value: Job) => setJobs((all) => all.map((item) => (item.id === job.id ? value : item)));
    const note = (entry: Application) => setPanel((p) => p && { ...p, applications: { ...p.applications, [job.id]: { ...p.applications[job.id], ...entry } } });
    let before: string | null = null;
    if (followed) setPanel((p) => { before = p?.applications[job.id]?.followed_at ?? null; return p && { ...p, applications: { ...p.applications, [job.id]: { ...p.applications[job.id], followed_at: new Date().toISOString() } } }; });
    setError(""); swap(next);
    try {
      const { application } = await api<{ application?: Application }>(`/api/jobs/${job.id}`, json("PATCH", patch));
      if (application) note(application);
      return true;
    } catch (e) { swap(job); if (followed) note({ followed_at: before }); setError((e as Error).message); return false; }
  }, []);

  const workflow = panel?.workflow;
  const range = useMemo<Range>(() => {
    const years = (key: "min_offer_experience" | "max_offer_experience") => workflowConfigSchema.shape[key].safeParse(workflow?.[key] ?? null).data ?? null;
    // Sin guardar vale el mínimo por defecto del esquema; null es que no quieres mínimo.
    const minSalary = workflowConfigSchema.shape.min_salary.safeParse(workflow?.min_salary).data ?? null;
    return { min: years("min_offer_experience"), max: years("max_offer_experience"), minSalary };
  }, [workflow]);

  // La oferta que abres se comprueba siempre. Al entrar se comprueba en su portal lo primero de la lista; al quitar una cerrada, sube otra y se comprueba también.
  const tried = useRef(new Set<string>()), [checking, setChecking] = useState(false), [opened, setOpened] = useState<string | null>(null);
  useEffect(() => {
    if (loading || checking || !panel) return;
    const reading = jobs.filter((job) => job.id === opened && isStale(job) && !tried.current.has(job.id)).map((job) => job.id);
    const ids = [...new Set([...reading, ...(tried.current.size < MAX_CHECKS ? toCheck(jobs, range, tried.current) : [])])].slice(0, 10);
    if (!ids.length) return;
    ids.forEach((id) => tried.current.add(id));
    setChecking(true);
    api<{ states: Record<string, State>; checkedAt: string }>("/api/jobs/check", json("POST", { ids }))
      .then(({ states, checkedAt }) => setJobs((all) => all.map((job) => states[job.id] === "closed" ? { ...job, closed: true } : states[job.id] === "open" ? { ...job, lastSeen: checkedAt } : job)))
      .catch(() => { for (let i = 0; i < MAX_CHECKS; i++) tried.current.add(String(i)); }) // Sin comprobar, la lista sigue sirviendo.
      .finally(() => setChecking(false));
  }, [jobs, range, panel, loading, checking, opened]);

  return { jobs, panel, setPanel, active, addRun, finished, loading, checking, setOpened, range, error, setError, reload, update };
}

export const euros = (value: number) => `${value.toLocaleString("es-ES")} €`;
export const day = (iso: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString("es-ES", options);
export const plural = (count: number, one: string, many: string) => `${count.toLocaleString("es-ES")} ${count === 1 ? one : many}`;

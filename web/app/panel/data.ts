"use client";
import { useCallback, useEffect, useState } from "react";
import { api, json } from "../../lib/api";
import { PARTS } from "../../lib/jobs/paging";
import type { Job, Status } from "../../lib/jobs/types";

export type Application = { since?: string | null; interview_at?: string | null };
export type Run = { id: string; status: string; started_at: string; finished_at: string | null; stats: { found?: number; cached?: number; analyzed?: number } | null; errors: unknown[] | null };
export type Schedule = { next_run_at: string; enabled: boolean } | null;
export type Panel = { workflow: Record<string, unknown>; applications: Record<string, Application>; schedule: Schedule; runs: Run[]; skills: string[] | null };

/** Descarga las ofertas una vez; a partir de ahí filtrar y ordenar es instantáneo. */
export function usePanel() {
  const [jobs, setJobs] = useState<Job[]>([]), [panel, setPanel] = useState<Panel | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");

  const reload = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const parts = Promise.all(Array.from({ length: PARTS }, (_, part) => api<{ jobs: Job[] }>(`/api/jobs?part=${part}`)));
      const [loaded] = await Promise.all([parts, api<Panel>("/api/panel").then(setPanel)]);
      setJobs(loaded.flatMap((part) => part.jobs));
    } catch (e) { setError((e as Error).message); }
    setLoading(false);
  }, []);
  useEffect(() => { void reload(); }, [reload]);

  /** Aplica el cambio al momento y lo deshace si el servidor lo rechaza. */
  const update = useCallback(async (job: Job, patch: { status?: Status; archived?: boolean; interview_at?: string | null }) => {
    const { interview_at, ...fields } = patch;
    const next = { ...job, ...fields, ...(patch.archived !== undefined && { archiveReason: patch.archived ? "Archivado manualmente" : "" }) };
    const swap = (value: Job) => setJobs((all) => all.map((item) => (item.id === job.id ? value : item)));
    setError(""); swap(next);
    try {
      const { application } = await api<{ application?: Application }>(`/api/jobs/${job.id}`, json("PATCH", patch));
      if (application) setPanel((p) => p && { ...p, applications: { ...p.applications, [job.id]: { ...p.applications[job.id], ...application } } });
      return true;
    } catch (e) { swap(job); setError((e as Error).message); return false; }
  }, []);

  return { jobs, panel, setPanel, loading, error, setError, reload, update };
}

export const euros = (value: number) => `${value.toLocaleString("es-ES")} €`;
export const day = (iso: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Date(iso).toLocaleDateString("es-ES", options);
export const plural = (count: number, one: string, many: string) => `${count.toLocaleString("es-ES")} ${count === 1 ? one : many}`;

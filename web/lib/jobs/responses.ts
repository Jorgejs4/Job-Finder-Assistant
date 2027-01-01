import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Generate } from "../cv/gemini";
import { mergePreferences } from "../preferences";
import { isSent } from "./follow-up";
import type { Job } from "./types";

type Sent = { applied_at?: string | null; role?: string };
export type Rate = { name: string; sent: number; replied: number };
const OTHER = "Otro puesto";

/** De las solicitudes enviadas, cuántas han tenido respuesta por portal y por puesto. */
export function responses(jobs: Job[], applications: Record<string, Sent>): { sources: Rate[]; roles: Rate[] } {
  const sent = jobs.filter((job) => isSent(job.status) || (job.status === "Rechazado" && applications[job.id]?.applied_at));
  const by = (pick: (job: Job) => string) => {
    const rows = new Map<string, Rate>();
    for (const job of sent) {
      const name = pick(job), row = rows.get(name) ?? { name, sent: 0, replied: 0 };
      row.sent++;
      if (job.status !== "Aplicado") row.replied++;
      rows.set(name, row);
    }
    return [...rows.values()].sort((a, b) => b.replied / b.sent - a.replied / a.sent || b.sent - a.sent || a.name.localeCompare(b.name));
  };
  return { sources: by((job) => job.source), roles: by((job) => applications[job.id]?.role || "Sin clasificar") };
}

/** A cuál de tus puestos corresponde un título, en el idioma que sea. */
export async function roleOf(generate: Generate, title: string, roles: string[]): Promise<string> {
  const schema = z.object({ role: z.enum([...roles, OTHER]) });
  return (await generate(`¿A cuál de estos puestos corresponde la oferta «${title}»? Si no es ninguno, responde «${OTHER}».\nPuestos: ${roles.join(", ")}`, schema)).role;
}

/** Anota una vez el puesto de una solicitud. Si falla, se reintenta en su siguiente cambio de fase. */
export async function saveRole(db: SupabaseClient, userId: string, jobId: string, generate: () => Generate) {
  try {
    const preferences = async () => (await db.from("user_profiles").select("preferences").eq("id", userId).single()).data?.preferences as { applications?: Record<string, Sent> } | undefined;
    if ((await preferences())?.applications?.[jobId]?.role) return;
    const [job, run] = await Promise.all([
      db.from("jobs").select("title").eq("user_id", userId).eq("id", jobId).single(),
      db.from("job_runs").select("roles:stats->profile->roles").eq("user_id", userId).not("stats->profile", "is", null).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    const roles = (run.data as { roles?: string[] } | null)?.roles;
    if (!job.data || !roles?.length) return;
    const role = await roleOf(generate(), (job.data as { title: string }).title, roles);
    // Se vuelve a leer: Gemini tarda y entretanto pueden haber cambiado otras preferencias.
    const current = await preferences();
    if (current) await db.from("user_profiles").update({ preferences: mergePreferences(current, { applications: { [jobId]: { role } } }) }).eq("id", userId);
  } catch (error) {
    console.error("[respuestas] No se pudo anotar el puesto", (error as Error).name);
  }
}

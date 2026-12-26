import { must, userRoute } from "../../../lib/session";

type Preferences = { workflow?: unknown; applications?: unknown };

/** Lo que el panel necesita además de las ofertas: configuración, fechas, ejecuciones y tu CV. */
export const GET = () => userRoute(async (db, userId) => {
  const [profile, schedule, runs, base] = await Promise.all([
    db.from("user_profiles").select("preferences").eq("id", userId).maybeSingle(),
    db.from("workflow_schedules").select("next_run_at,enabled").eq("user_id", userId).maybeSingle(),
    db.from("job_runs").select("id,status,started_at,finished_at,stats,errors").eq("user_id", userId).order("started_at", { ascending: false }).limit(50),
    db.from("base_cvs").select("content").eq("user_id", userId).eq("status", "confirmed").maybeSingle(),
  ]);
  const preferences = (must(profile, "No se pudo cargar tu configuración.") as { preferences?: Preferences } | null)?.preferences || {};
  const content = (base.data as { content?: { skills?: { items?: string[] }[] } } | null)?.content;
  return {
    workflow: preferences.workflow || {}, applications: preferences.applications || {},
    schedule: must(schedule, "No se pudo cargar la programación."), runs: must(runs, "No se pudieron cargar las búsquedas.") || [],
    skills: content ? (content.skills || []).flatMap((group) => group.items || []) : null,
  };
});

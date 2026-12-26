import { mergePreferences } from "../../../lib/preferences";
import { must, RouteError, userRoute } from "../../../lib/session";
import { workflowConfigSchema } from "../../../lib/workflow-config";

/** Guarda la configuración y la copia en la búsqueda automática, que lee la suya propia. */
export const PATCH = (request: Request) => userRoute(async (db, userId) => {
  const body = await request.json().catch(() => null) as { workflow?: unknown; enabled?: unknown } | null;
  const parsed = workflowConfigSchema.safeParse(body?.workflow);
  if (!parsed.success) throw new RouteError(parsed.error.issues[0]?.message || "Revisa la configuración.", 400);
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences: unknown };
  must(await db.from("user_profiles").update({ preferences: mergePreferences(profile.preferences, { workflow: parsed.data }) }).eq("id", userId).select("id"), "No se pudo guardar la configuración.");

  const row = { config: parsed.data, enabled: body?.enabled !== false };
  const updated = must(await db.from("workflow_schedules").update(row).eq("user_id", userId).select("next_run_at,enabled").maybeSingle(), "Se guardó tu configuración, pero no la programación. Vuelve a guardar.");
  const schedule = updated ?? must(await db.from("workflow_schedules").insert({ ...row, user_id: userId, next_run_at: new Date().toISOString() }).select("next_run_at,enabled").single(), "Se guardó tu configuración, pero no la programación. Vuelve a guardar.");
  return { workflow: parsed.data, schedule };
});

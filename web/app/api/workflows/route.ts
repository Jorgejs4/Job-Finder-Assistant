import { launchWorkflow } from "../../../lib/github";
import { queueRun, RUN_COLUMNS } from "../../../lib/jobs/launch";
import { must, RouteError, userRoute } from "../../../lib/session";
import { workflowConfigSchema } from "../../../lib/workflow-config";

const WORKFLOWS = { search: "tenant-scrape.yml", reanalyze: "tenant-reanalyze.yml" } as const;

export const POST = (request: Request) => userRoute(async (db, userId) => {
  const { action } = await request.json().catch(() => ({})) as { action?: string };
  if (action !== "search" && action !== "reanalyze") throw new RouteError("Esa acción no existe.", 400);
  if (!process.env.GITHUB_TOKEN || !process.env.GITHUB_REPO) throw new RouteError("Falta configurar GitHub Actions en el servidor.", 503);
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences?: { workflow?: unknown } };
  const config = workflowConfigSchema.safeParse(profile.preferences?.workflow || {});
  if (!config.success) throw new RouteError("Revisa y guarda la configuración antes de buscar.", 400);
  const inputs = { user_id: userId, config_json: JSON.stringify({ ...config.data, reanalyze: action === "reanalyze" }) };
  return { run: await queueRun(db, userId, () => launchWorkflow(WORKFLOWS[action], inputs)) };
});

/** Lo justo para seguir una búsqueda sin volver a cargar el panel. */
export const GET = () => userRoute(async (db, userId) => {
  const [run, schedule] = await Promise.all([
    db.from("job_runs").select(RUN_COLUMNS).eq("user_id", userId).order("started_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("workflow_schedules").select("next_run_at,enabled").eq("user_id", userId).maybeSingle(),
  ]);
  return { run: must(run, "No se pudo consultar la búsqueda."), schedule: must(schedule, "No se pudo cargar la programación.") };
});

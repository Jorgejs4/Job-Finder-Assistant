import { launchWorkflow } from "../../../lib/github";
import { RUN_LIMIT_MS } from "../../../lib/jobs/runs";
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
  // Dos procesos a la vez se pisan y gastan el doble de cuota.
  const since = new Date(Date.now() - RUN_LIMIT_MS).toISOString();
  const running = must(await db.from("job_runs").select("id").eq("user_id", userId).eq("status", "running").gt("started_at", since).limit(1), "No se pudo comprobar si hay una búsqueda en marcha.");
  if (running?.length) throw new RouteError("Ya hay una búsqueda en marcha. Espera a que termine.", 409);
  const inputs = { user_id: userId, config_json: JSON.stringify({ ...config.data, reanalyze: action === "reanalyze" }) };
  const response = await launchWorkflow(WORKFLOWS[action], inputs);
  if (!response?.ok) {
    console.error("[panel] GitHub rechazó el proceso", { status: response?.status });
    throw new RouteError(response && [401, 403, 404].includes(response.status)
      ? "GitHub no permite lanzar la búsqueda. El token de la web necesita permiso de Actions sobre el repositorio."
      : "No se pudo contactar con GitHub. Inténtalo de nuevo.", 502);
  }
  return { ok: true };
});

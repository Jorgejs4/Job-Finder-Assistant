import { must, RouteError, userRoute } from "../../../lib/session";
import { workflowConfigSchema } from "../../../lib/workflow-config";

const WORKFLOWS = { search: "tenant-scrape.yml", reanalyze: "tenant-reanalyze.yml" } as const;

export const POST = (request: Request) => userRoute(async (db, userId) => {
  const { action } = await request.json().catch(() => ({})) as { action?: string };
  if (action !== "search" && action !== "reanalyze") throw new RouteError("Esa acción no existe.", 400);
  const { GITHUB_TOKEN: token, GITHUB_REPO: repo } = process.env;
  if (!token || !repo) throw new RouteError("Falta configurar GitHub Actions en el servidor.", 503);
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences?: { workflow?: unknown } };
  const config = workflowConfigSchema.safeParse(profile.preferences?.workflow || {});
  if (!config.success) throw new RouteError("Revisa y guarda la configuración antes de buscar.", 400);
  const inputs = { user_id: userId, config_json: JSON.stringify({ ...config.data, reanalyze: action === "reanalyze" }) };
  const response = await fetch(`https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOWS[action]}/dispatches`, {
    method: "POST", headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", inputs }),
  }).catch(() => null);
  if (!response?.ok) {
    console.error("[panel] GitHub rechazó el proceso", { status: response?.status });
    throw new RouteError(response && [401, 403, 404].includes(response.status)
      ? "GitHub no permite lanzar la búsqueda. El token de la web necesita permiso de Actions sobre el repositorio privado."
      : "No se pudo contactar con GitHub. Inténtalo de nuevo.", 502);
  }
  return { ok: true };
});

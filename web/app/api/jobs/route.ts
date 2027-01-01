import { launchWorkflow } from "../../../lib/github";
import { queueRun } from "../../../lib/jobs/launch";
import { ownOffer } from "../../../lib/jobs/own";
import { PARTS, readPart } from "../../../lib/jobs/paging";
import { SLIM_COLUMNS, toJob } from "../../../lib/jobs/types";
import { must, RouteError, userRoute } from "../../../lib/session";
import { workflowConfigSchema } from "../../../lib/workflow-config";

/** Una de las partes del resumen de ofertas. El panel las pide todas a la vez. */
export const GET = (request: Request) => userRoute(async (db, userId) => {
  const part = Number(new URL(request.url).searchParams.get("part"));
  if (!Number.isInteger(part) || part < 0 || part >= PARTS) throw new RouteError("Petición no válida.", 400);
  return { jobs: (must(await readPart(() => db.from("jobs").select(SLIM_COLUMNS).eq("user_id", userId), part), "No se pudieron cargar las ofertas.") || []).map(toJob) };
});

/** Guarda una oferta que has pegado y pide su nota. El CV y la carta se crean después, como en las demás. */
export const POST = (request: Request) => userRoute(async (db, userId) => {
  const { row, error } = ownOffer(await request.json().catch(() => null));
  if (!row) throw new RouteError(error, 400);
  const inserted = await db.from("jobs").insert({ ...row, user_id: userId }).select("id").single();
  let id = inserted.data?.id as string | undefined;
  if (inserted.error?.code === "23505") {
    // Ya la tenías: no se sobrescribe, solo vuelve a estar a la vista.
    const old = must(await db.from("jobs").select("id,status").eq("user_id", userId).eq("canonical_url", row.canonical_url).single(), "No se pudo guardar la oferta.") as { id: string; status: string };
    must(await db.from("jobs").update({ archived: false, archive_reason: null, ...(old.status === "Nuevo" && { status: "Interesado" }) }).eq("user_id", userId).eq("id", old.id).select("id"), "No se pudo guardar la oferta.");
    id = old.id;
  } else must(inserted, "No se pudo guardar la oferta.");

  // Si ahora no se puede pedir la nota (otra búsqueda en marcha, GitHub caído), la pondrá la siguiente búsqueda.
  try {
    const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences?: { workflow?: unknown } };
    const config = JSON.stringify({ ...workflowConfigSchema.parse(profile.preferences?.workflow || {}), offer_id: id });
    await queueRun(db, userId, () => launchWorkflow("tenant-reanalyze.yml", { user_id: userId, config_json: config }));
  } catch (reason) {
    console.error("[panel] La oferta pegada se queda sin nota por ahora", { name: reason instanceof Error ? reason.name : typeof reason });
  }
  return { id };
});

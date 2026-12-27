import { checkOffer, isCheckable, type State } from "../../../../lib/jobs/availability";
import { isClosed } from "../../../../lib/jobs/types";
import { must, RouteError, userRoute } from "../../../../lib/session";

export const maxDuration = 60;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Comprueba en su portal si unas pocas ofertas siguen abiertas y guarda el resultado. */
export const POST = (request: Request) => userRoute(async (db, userId) => {
  const { ids } = await request.json().catch(() => ({})) as { ids?: unknown };
  if (!Array.isArray(ids) || !ids.length || ids.length > 10 || !ids.every((id) => typeof id === "string" && UUID.test(id))) throw new RouteError("Petición no válida.", 400);
  const rows = must(await db.from("jobs").select("id,canonical_url,sync_status").eq("user_id", userId).in("id", ids), "No se pudieron comprobar las ofertas.") as { id: string; canonical_url: string; sync_status: string }[];
  const pending = rows.filter((row) => !isClosed(row.sync_status) && isCheckable(row.canonical_url));
  const states: Record<string, State> = Object.fromEntries(await Promise.all(pending.map(async (row) => [row.id, await checkOffer(row.canonical_url)] as const)));

  const checkedAt = new Date().toISOString();
  const save = async (state: State, updates: object) => {
    const matching = pending.filter((row) => states[row.id] === state).map((row) => row.id);
    if (matching.length) must(await db.from("jobs").update(updates).eq("user_id", userId).in("id", matching), "No se pudo guardar la comprobación.");
  };
  await Promise.all([
    save("open", { sync_status: "active", last_seen_at: checkedAt, invalidated_at: null, invalid_reason: null }),
    save("closed", { sync_status: "closed", invalidated_at: checkedAt, invalid_reason: "Ya no admite solicitudes" }),
  ]);
  return { states, checkedAt };
});

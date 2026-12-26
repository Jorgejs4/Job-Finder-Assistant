import { PARTS, readPart } from "../../../lib/jobs/paging";
import { SLIM_COLUMNS, toJob } from "../../../lib/jobs/types";
import { must, RouteError, userRoute } from "../../../lib/session";

/** Una de las partes del resumen de ofertas. El panel las pide todas a la vez. */
export const GET = (request: Request) => userRoute(async (db, userId) => {
  const part = Number(new URL(request.url).searchParams.get("part"));
  if (!Number.isInteger(part) || part < 0 || part >= PARTS) throw new RouteError("Petición no válida.", 400);
  return { jobs: (must(await readPart(() => db.from("jobs").select(SLIM_COLUMNS).eq("user_id", userId), part), "No se pudieron cargar las ofertas.") || []).map(toJob) };
});

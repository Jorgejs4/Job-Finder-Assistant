import type { SupabaseClient } from "@supabase/supabase-js";
import { must, RouteError } from "../session";
import { isActive, RUN_LIMIT_MS } from "./runs";

export const RUN_COLUMNS = "id,status,started_at,finished_at,stats,errors";

/** Apunta la búsqueda en la cola y la lanza; si no se puede lanzar, la borra. */
export async function queueRun(db: SupabaseClient, userId: string, dispatch: () => Promise<Response | null>) {
  // Dos procesos a la vez se pisan y gastan el doble de cuota.
  const since = new Date(Date.now() - RUN_LIMIT_MS).toISOString();
  const open = must(await db.from("job_runs").select("status,started_at").eq("user_id", userId).in("status", ["queued", "running"]).gt("started_at", since), "No se pudo comprobar si hay una búsqueda en marcha.");
  if (open?.some((run) => isActive(run))) throw new RouteError("Ya hay una búsqueda en marcha. Espera a que termine.", 409);
  // La fila se crea antes de llamar a GitHub para que el proceso la encuentre al arrancar.
  const run = must(await db.from("job_runs").insert({ user_id: userId, run_key: crypto.randomUUID(), status: "queued" }).select(RUN_COLUMNS).single(), "No se pudo apuntar la búsqueda.");
  const response = await dispatch();
  if (response?.ok) return run!;
  console.error("[panel] GitHub rechazó el proceso", { status: response?.status });
  must(await db.from("job_runs").delete().eq("user_id", userId).eq("id", run!.id), "No se pudo contactar con GitHub. Inténtalo de nuevo.");
  throw new RouteError(response && [401, 403, 404].includes(response.status)
    ? "GitHub no permite lanzar la búsqueda. El token de la web necesita permiso de Actions sobre el repositorio."
    : "No se pudo contactar con GitHub. Inténtalo de nuevo.", 502);
}

/** Tras cada búsqueda (GitHub Actions): deja creados el CV y la carta de las que toca solicitar. No envía nada. */
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { dailyLimit } from "../lib/cv/access";
import { serverGenerate } from "../lib/cv/gemini";
import { withDiscards } from "../lib/jobs/discards";
import { PARTS, readPart } from "../lib/jobs/paging";
import { prepare, ServerRepo } from "../lib/jobs/prepare";
import { pickToday } from "../lib/jobs/today";
import { SLIM_COLUMNS, toJob } from "../lib/jobs/types";
import { savedRange } from "../lib/workflow-config";

async function main() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, GITHUB_EVENT_PATH: event } = process.env;
  // El usuario se lee del evento: el entorno se imprime en el registro.
  const user: unknown = event && JSON.parse(readFileSync(event, "utf8")).inputs?.user_id;
  if (!url || !key || typeof user !== "string" || !user) throw new Error("Falta la configuración del servidor o el usuario.");
  const db = createClient(url, key, { auth: { persistSession: false } });

  const parts = await Promise.all(Array.from({ length: PARTS }, (_, part) => readPart(() => db.from("jobs").select(SLIM_COLUMNS).eq("user_id", user), part)));
  const profile = await db.from("user_profiles").select("preferences").eq("id", user).maybeSingle();
  if (profile.error || parts.some((part) => part.error)) throw new Error("No se pudieron leer las ofertas.");
  const preferences = profile.data?.preferences ?? {};
  const jobs = withDiscards(parts.flatMap((part) => part.data ?? []).map(toJob));
  const range = savedRange(preferences.workflow, preferences.offers?.internships !== false);
  const picks = pickToday(jobs, range, preferences.applications ?? {});
  const { created, failed } = await prepare(picks.map((job) => job.id), new ServerRepo(db, user), serverGenerate(), dailyLimit());
  console.log(`[Solicitudes] ${picks.length} ofertas, ${created} documentos creados, sin crear: ${failed.join(", ") || "ninguno"}`);
}

main().catch((error) => { console.error("[Solicitudes]", error instanceof Error ? error.message : "Error"); process.exit(1); });

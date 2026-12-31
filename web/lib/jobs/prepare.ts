import type { SupabaseClient } from "@supabase/supabase-js";
import { offerLanguage } from "../../app/ofertas/[id]/cv/studio-state";
import { StudioError } from "../cv/errors";
import type { Generate } from "../cv/gemini";
import { SupabaseRepo, type StudioRepo } from "../cv/repository";
import { getStudio, runAction } from "../cv/service";
import { DAILY } from "./today";

/** Un CV y una carta por cada solicitud del día; ni más aunque se busque varias veces. */
export const AUTO_LIMIT = DAILY * 2;
const AUTO = "auto-";

/** Sin sesión no vale `reserve_ai_usage`: con la clave de servidor se anota a mano, con los mismos límites. */
export class ServerRepo extends SupabaseRepo {
  constructor(private readonly server: SupabaseClient, private readonly user: string) { super(server, user); }

  async reserveUsage(operation: string, limit: number) {
    const day = new Date().toISOString().slice(0, 10);
    const { data, error } = await this.server.from("ai_usage").select("operation").eq("user_id", this.user).gte("created_at", `${day}T00:00:00Z`);
    if (error) throw new StudioError("No se pudo leer el uso de hoy.", 500, "database");
    if (data.length >= limit || data.filter((row) => String(row.operation).startsWith(AUTO)).length >= AUTO_LIMIT) return null;
    const added = await this.server.from("ai_usage").insert({ user_id: this.user, operation: `${AUTO}${operation}` }).select("id").single();
    if (added.error) throw new StudioError("No se pudo anotar el uso.", 500, "database");
    return String(added.data.id);
  }
  async finishUsage(id: string, outcome: string) {
    await this.server.from("ai_usage").update({ outcome: outcome.slice(0, 50) }).eq("id", id).eq("user_id", this.user);
  }
}

/** Con estos fallos no tiene sentido seguir con las demás. */
const STOP = new Set(["daily_limit", "quota_exhausted", "ai_unavailable", "base_cv_required"]);

/** Crea el CV y la carta que falten. No sustituye ninguno que ya exista. */
export async function prepare(ids: string[], repo: StudioRepo, generate: Generate, limit: number) {
  const done = { created: 0, failed: [] as string[] };
  for (const id of ids) for (const kind of ["cv", "cover_letter"] as const) {
    try {
      const studio = await getStudio(repo, id);
      if (!studio.base) return done;
      if (studio.versions.some((version) => version.kind === kind)) continue;
      await runAction(repo, generate, id, { action: "generate", kind, language: offerLanguage(studio.offerText) }, limit);
      done.created++;
    } catch (error) {
      // Solo el código: estos registros son públicos.
      const code = error instanceof StudioError ? error.code : "unexpected";
      done.failed.push(code);
      if (STOP.has(code)) return done;
    }
  }
  return done;
}

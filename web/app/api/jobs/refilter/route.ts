import { planRefilter, type RuleInput } from "../../../../lib/jobs/archive-rules";
import { PARTS, readPart } from "../../../../lib/jobs/paging";
import { must, userRoute } from "../../../../lib/session";
import { workflowConfigSchema } from "../../../../lib/workflow-config";

export const maxDuration = 60;
const COLUMNS = "id,title,location,description,status,archived,archive_reason,score:analysis->match_score,mode:analysis->>work_mode";

/** Sin `apply` solo cuenta lo que cambiaría, para poder preguntar antes. */
export const POST = (request: Request) => userRoute(async (db, userId) => {
  const { apply } = await request.json().catch(() => ({})) as { apply?: boolean };
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences?: { workflow?: { locations?: unknown } } };
  const cities = workflowConfigSchema.shape.locations.safeParse(profile.preferences?.workflow?.locations ?? undefined);
  const parts = await Promise.all(Array.from({ length: PARTS }, (_, part) =>
    readPart<RuleInput>(() => db.from("jobs").select(COLUMNS).eq("user_id", userId).not("analysis->match_score", "is", null), part)));
  const rows = parts.flatMap((part) => must(part, "No se pudieron revisar las ofertas.") || []);
  const changes = planRefilter(rows, cities.success ? cities.data : []);

  if (apply === true) {
    const groups = new Map<string, { archived: boolean; reason: string | null; ids: string[] }>();
    for (const { id, archived, reason } of changes) {
      const key = String(reason), group = groups.get(key) || { archived, reason, ids: [] };
      group.ids.push(id); groups.set(key, group);
    }
    const updates = [...groups.values()].flatMap(({ archived, reason, ids }) =>
      Array.from({ length: Math.ceil(ids.length / 100) }, (_, i) => ({ archived, reason, ids: ids.slice(i * 100, (i + 1) * 100) })));
    for (let i = 0; i < updates.length; i += 6) {
      const results = await Promise.all(updates.slice(i, i + 6).map(({ archived, reason, ids }) =>
        db.from("jobs").update({ archived, archive_reason: reason }).eq("user_id", userId).in("id", ids)));
      results.forEach((result) => must(result, "El filtrado se quedó a medias. Vuelve a lanzarlo para terminarlo."));
    }
  }
  const archived = changes.filter((change) => change.archived);
  const reasons = new Map<string, number>();
  for (const { reason } of archived) reasons.set(reason!, (reasons.get(reason!) || 0) + 1);
  return { archived: archived.length, restored: changes.length - archived.length, reasons: [...reasons].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count) };
});

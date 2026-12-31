import { baseText } from "../../../lib/cv/claims";
import type { BaseCv } from "../../../lib/cv/types";
import { learningPlan } from "../../../lib/jobs/learn";
import { LOW_SCORE } from "../../../lib/jobs/query";
import { toRequirements } from "../../../lib/jobs/requirements";
import { must, userRoute } from "../../../lib/session";

type Row = { id: string; title: string | null; company: string | null; tech: unknown; requirements: unknown };
type Base = { content: BaseCv; confirmed_facts: { value: string }[] | null };

export const GET = () => userRoute(async (db, userId) => {
  const [jobs, cv] = await Promise.all([
    // Con «->» la nota se compara como número (jsonb), no como texto. 500 filas caben en una sola consulta.
    db.from("jobs").select("id,title,company,tech:analysis->tech_stack,requirements:analysis->requirements")
      .eq("user_id", userId).not("archived", "is", true).gte("analysis->match_score", LOW_SCORE).not("analysis->requirements", "is", null)
      .order("created_at", { ascending: false }).limit(500),
    db.from("base_cvs").select("content,confirmed_facts").eq("user_id", userId).eq("status", "confirmed").maybeSingle(),
  ]);
  const base = must(cv, "No se pudo leer tu CV.") as Base | null;
  const offers = (must(jobs, "No se pudieron revisar las ofertas.") as unknown as Row[] || []).flatMap((row) => {
    const requirements = toRequirements(row.requirements);
    return requirements ? [{ id: row.id, title: row.title || "Sin título", company: row.company || "", tech: Array.isArray(row.tech) ? row.tech.map(String) : [], requirements }] : [];
  });
  // Cuentan las habilidades, lo que confirmaste y lo que nombra el resto del CV.
  const owned = base ? [...base.content.skills.flatMap((group) => group.items), ...(base.confirmed_facts || []).map((fact) => fact.value), baseText(base.content)] : [];
  return { ...learningPlan(offers, owned), hasCv: !!base };
});

import { after } from "next/server";
import { serverGenerate } from "../../../../lib/cv/gemini";
import { applicationEntry, isSent } from "../../../../lib/jobs/follow-up";
import { saveRole } from "../../../../lib/jobs/responses";
import { archivedBy, isDiscard } from "../../../../lib/jobs/discards";
import { isStatus, type Status } from "../../../../lib/jobs/types";
import { mergePreferences } from "../../../../lib/preferences";
import { must, RouteError, userRoute } from "../../../../lib/session";

type Context = { params: Promise<{ id: string }> };
const DETAIL = "id,status,affinity:analysis->affinity,description,canonical_url,date_posted,summary:analysis->summary,advice:analysis->tailored_advice,letter:analysis->cover_letter,interview:analysis->interview_prep,company_profile:analysis->company_profile,research:analysis->company_research,projects:analysis->project_match,experience:analysis->required_experience,requirements:analysis->requirements";

export const GET = (_: Request, { params }: Context) => userRoute(async (db, userId) => {
  const { id } = await params;
  const job = must(await db.from("jobs").select(DETAIL).eq("user_id", userId).eq("id", id).maybeSingle(), "No se pudo abrir la oferta.");
  if (!job) throw new RouteError("Esta oferta ya no existe.", 404);
  const { data: documents } = await db.from("job_documents").select("id").eq("user_id", userId).eq("job_id", id).limit(1);
  return { job, hasDocuments: !!documents?.length };
});

export const PATCH = (request: Request, { params }: Context) => userRoute(async (db, userId) => {
  const { id } = await params;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const updates: Record<string, unknown> = {};
  if (body?.status !== undefined) {
    if (!isStatus(body.status)) throw new RouteError("Ese estado no existe.", 400);
    updates.status = body.status;
  }
  if (body?.archived !== undefined) {
    if (typeof body.archived !== "boolean") throw new RouteError("Petición no válida.", 400);
    if (body.reason !== undefined && !(body.archived && isDiscard(body.reason))) throw new RouteError("Petición no válida.", 400);
    updates.archived = body.archived;
    updates.archive_reason = body.archived ? archivedBy(isDiscard(body.reason) ? body.reason : undefined) : null;
  }
  const interview = body?.interview_at;
  if (interview !== undefined && interview !== null && (typeof interview !== "string" || Number.isNaN(Date.parse(interview)))) throw new RouteError("La fecha no es válida.", 400);
  const followed = body?.followed;
  if (followed !== undefined && followed !== true) throw new RouteError("Petición no válida.", 400);
  if (!Object.keys(updates).length && interview === undefined && !followed) throw new RouteError("No hay nada que guardar.", 400);

  const job = Object.keys(updates).length
    ? must(await db.from("jobs").update(updates).eq("user_id", userId).eq("id", id).select("id").maybeSingle(), "No se pudo guardar el cambio.")
    : must(await db.from("jobs").select("id").eq("user_id", userId).eq("id", id).maybeSingle(), "No se pudo guardar el cambio.");
  if (!job) throw new RouteError("Esta oferta ya no existe.", 404);
  if (updates.status === undefined && interview === undefined && !followed) return { ok: true };

  // La fecha de cada fase no tiene columna propia: se guarda con tus preferencias.
  const entry = applicationEntry({ status: updates.status as Status | undefined, interview_at: interview as string | null | undefined, followed });
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo guardar la fecha.") as { preferences: unknown };
  must(await db.from("user_profiles").update({ preferences: mergePreferences(profile.preferences, { applications: { [id]: entry } }) }).eq("id", userId).select("id"), "No se pudo guardar la fecha.");
  // Después de responder: si Gemini tarda o falla, el cambio ya está guardado.
  if (updates.status && isSent(updates.status as Status)) after(() => saveRole(db, userId, id, serverGenerate));
  return { ok: true, application: entry };
});

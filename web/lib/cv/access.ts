import { NextResponse } from "next/server";
import { supabaseServer } from "../supabase-server";
import { StudioError } from "./errors";
import { SupabaseRepo, type StudioRepo } from "./repository";

export function isAllowedEmail(email: string | undefined, list: string | undefined): boolean {
  const allowed = (list ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  return !!email && allowed.includes(email.trim().toLowerCase());
}

export function dailyLimit(value = process.env.CV_STUDIO_DAILY_LIMIT): number {
  return value && /^\d+$/.test(value.trim()) ? Number(value) : 50;
}

/** Reserva una operación antes de llamar a Gemini y anota cómo terminó. */
export async function withAiQuota<T>(repo: StudioRepo, operation: string, limit: number, fn: () => Promise<T>): Promise<T> {
  const id = await repo.reserveUsage(operation, limit);
  if (!id) throw new StudioError("Has alcanzado el límite diario del Estudio. Vuelve mañana.", 429, "daily_limit");
  try {
    const result = await fn();
    await repo.finishUsage(id, "ok");
    return result;
  } catch (error) {
    await repo.finishUsage(id, error instanceof StudioError ? error.code : "error");
    throw error;
  }
}

export async function requireStudioUser(): Promise<StudioRepo> {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new StudioError("Inicia sesión para continuar.", 401, "unauthenticated");
  if (!isAllowedEmail(user.email, process.env.CV_STUDIO_ALLOWED_EMAILS))
    throw new StudioError("Tu cuenta no tiene acceso al Estudio de CV.", 403, "forbidden");
  return new SupabaseRepo(supabase, user.id);
}

/** Envuelve una ruta: comprueba el acceso y convierte los errores en respuestas. */
export async function studioRoute(handler: (repo: StudioRepo) => Promise<Response | object>): Promise<Response> {
  try {
    const result = await handler(await requireStudioUser());
    return result instanceof Response ? result : NextResponse.json(result);
  } catch (error) {
    if (error instanceof StudioError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    console.error("[cv-studio] Error inesperado", { name: error instanceof Error ? error.name : typeof error });
    return NextResponse.json({ error: "Algo ha fallado. Inténtalo de nuevo.", code: "unexpected" }, { status: 500 });
  }
}

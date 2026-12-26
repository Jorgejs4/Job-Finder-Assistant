import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { supabaseServer } from "./supabase-server";

export class RouteError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

/** Lanza un mensaje que se puede mostrar y deja el detalle técnico solo en el registro. */
export function must<T>({ data, error }: { data: T; error: { code?: string; message: string } | null }, message: string): T {
  if (!error) return data;
  console.error("[panel]", message, { code: error.code });
  throw new RouteError(message, 500);
}

/** Ruta que exige sesión. La base de datos aplica además sus propias reglas de acceso. */
export async function userRoute(handler: (db: SupabaseClient, userId: string) => Promise<Response | object>): Promise<Response> {
  try {
    const db = await supabaseServer();
    const { data: { user } } = await db.auth.getUser();
    if (!user) throw new RouteError("Tu sesión ha caducado. Vuelve a iniciar sesión.", 401);
    const result = await handler(db, user.id);
    return result instanceof Response ? result : NextResponse.json(result);
  } catch (error) {
    if (error instanceof RouteError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("[panel] Error inesperado", { name: error instanceof Error ? error.name : typeof error });
    return NextResponse.json({ error: "Algo ha fallado. Inténtalo de nuevo." }, { status: 500 });
  }
}

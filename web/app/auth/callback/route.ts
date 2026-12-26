import { NextResponse } from "next/server";
import { supabaseServer } from "../../../lib/supabase-server";

export async function GET(request: Request) {
  // Sin código, Google o Supabase han rechazado la entrada o se ha cancelado.
  const code = new URL(request.url).searchParams.get("code");
  const failed = !code || !!(await (await supabaseServer()).auth.exchangeCodeForSession(code)).error;
  return NextResponse.redirect(new URL(failed ? "/login?error=1" : "/", request.url));
}

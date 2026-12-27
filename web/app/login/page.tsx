import { redirect } from "next/navigation";
import { supabaseServer } from "../../lib/supabase-server";
import GoogleButton from "./google";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  if (user) redirect("/");
  return <main className="login card"><img src="/icon.svg" alt="" width={64} height={64} /><h1>Job Finder Assistant</h1><p className="muted">Tus ofertas de empleo, analizadas y ordenadas.</p><GoogleButton failed={!!(await searchParams).error} /></main>;
}

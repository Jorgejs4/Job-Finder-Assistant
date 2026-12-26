import { redirect } from "next/navigation";
import { supabaseServer } from "../lib/supabase-server";
import Dashboard from "./dashboard";

export default async function Home({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  return <Dashboard email={user.email || ""} initialTab={(await searchParams).tab} />;
}

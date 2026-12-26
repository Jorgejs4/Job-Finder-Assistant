import { redirect } from "next/navigation";
import { supabaseServer } from "../../../../lib/supabase-server";
import Studio from "./studio";

export default async function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  if (!user) redirect("/login");
  return <Studio email={user.email || ""} jobId={(await params).id} />;
}

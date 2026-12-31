import { redirect } from "next/navigation";
import { supabaseServer } from "../../../../lib/supabase-server";
import Apply from "./apply";

export default async function ApplyPage({ params }: { params: Promise<{ id: string }> }) {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  if (!user) redirect("/login");
  return <Apply email={user.email || ""} jobId={(await params).id} />;
}

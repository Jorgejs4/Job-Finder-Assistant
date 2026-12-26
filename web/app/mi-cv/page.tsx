import { redirect } from "next/navigation";
import { supabaseServer } from "../../lib/supabase-server";
import BaseCvEditor from "./editor";

export default async function MyCvPage() {
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  if (!user) redirect("/login");
  return <BaseCvEditor email={user.email || ""} />;
}

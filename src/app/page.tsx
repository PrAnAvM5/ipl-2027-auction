import { redirect } from "next/navigation";
import type { HomeState } from "@/lib/game";
import { getUser } from "@/lib/me";
import { supabaseServer } from "@/lib/supabase/server";
import { HomeView } from "./HomeView";

export const dynamic = "force-dynamic";

export default async function Home() {
  const user = await getUser();
  if (!user) redirect("/login");
  const { data, error } = await (await supabaseServer()).rpc("home");
  if (error || !data) throw new Error(`home failed: ${error?.message ?? "no data"}`);
  return <HomeView home={data as HomeState} email={user.email ?? ""} />;
}

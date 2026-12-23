import { redirect } from "next/navigation";
import { getMe } from "@/lib/me";
import type { Forecast } from "@/lib/season/forecast";
import type { RoomState } from "@/lib/room/types";
import { supabaseServer } from "@/lib/supabase/server";
import { LoadFixtures } from "./LoadFixtures";
import { LoadForecast } from "./LoadForecast";
import styles from "../admin.module.css";

export const dynamic = "force-dynamic";

export default async function SeasonAdminPage() {
  const me = await getMe();
  if (!me) redirect("/login");
  if (!me.participant?.isAdmin) redirect("/");
  const supabase = await supabaseServer();
  const [room, forecast, settings] = await Promise.all([
    supabase.rpc("room_state"), supabase.rpc("forecast_view"), supabase.from("game_settings").select("main_admin_code").single(),
  ]);
  if (!room.data || !settings.data) throw new Error("Couldn't load the league.");
  return (
    <main className={styles.screen}>
      <a href="/room">Back to the league</a>
      <LoadFixtures />
      {settings.data.main_admin_code === me.participant.franchiseCode && (
        <LoadForecast teams={(room.data as RoomState).squads.map((s) => s.franchise_code)} loaded={!!(forecast.data as Forecast | null)} />
      )}
    </main>
  );
}

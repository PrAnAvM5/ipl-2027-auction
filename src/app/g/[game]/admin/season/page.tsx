import { redirect } from "next/navigation";
import { requireGame } from "@/lib/me";
import type { RoomState } from "@/lib/room/types";
import { supabaseServer } from "@/lib/supabase/server";
import { LoadFixtures } from "./LoadFixtures";
import { LoadForecast } from "./LoadForecast";
import styles from "../admin.module.css";

export const dynamic = "force-dynamic";

/** Fixtures are shared by every game and forecasts are private, so this is for the platform owner only. */
export default async function SeasonAdminPage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params, "admin");
  if (!game.is_owner) redirect(`/g/${game.id}/admin`);
  const supabase = await supabaseServer(game.id);
  const [room, forecast] = await Promise.all([supabase.rpc("room_state"), supabase.rpc("forecast_view")]);
  if (!room.data) throw new Error("Couldn't load the game.");
  return (
    <main className={styles.screen}>
      <a href={`/g/${game.id}/admin/settings`}>Back to settings</a>
      <LoadFixtures />
      <LoadForecast teams={(room.data as RoomState).squads.map((s) => s.franchise_code)} loaded={!!forecast.data} />
    </main>
  );
}

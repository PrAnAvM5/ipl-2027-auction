import { requireGame } from "@/lib/me";
import type { ListedPlayer } from "@/lib/room/players";
import { supabaseServer } from "@/lib/supabase/server";
import type { AdminGame } from "../types";
import { Settings } from "./Settings";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params, "admin");
  const supabase = await supabaseServer(game.id);
  const [admin, rules, players] = await Promise.all([supabase.rpc("admin_game"), supabase.rpc("rulebook"), supabase.rpc("player_list")]);
  if (!admin.data || !players.data) throw new Error("Couldn't load the game.");
  return <Settings initial={admin.data as AdminGame} rulebook={(rules.data as string) ?? ""} players={players.data as ListedPlayer[]} />;
}

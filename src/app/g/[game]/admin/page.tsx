import { requireGame } from "@/lib/me";
import type { ListedPlayer } from "@/lib/room/players";
import { supabaseServer } from "@/lib/supabase/server";
import { Manage } from "./Manage";
import type { AdminGame } from "./types";

export const dynamic = "force-dynamic";

export default async function ManagePage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params, "admin");
  const supabase = await supabaseServer(game.id);
  const [admin, rules, players] = await Promise.all([supabase.rpc("admin_game"), supabase.rpc("rulebook"), supabase.rpc("player_list")]);
  if (!admin.data || !players.data) throw new Error(`Couldn't load the game: ${admin.error?.message ?? players.error?.message}`);
  return <Manage initial={admin.data as AdminGame} rulebook={(rules.data as string) ?? ""} players={players.data as ListedPlayer[]} />;
}

import { requireGame } from "@/lib/me";
import type { ListedPlayer } from "@/lib/room/players";
import type { RoomState } from "@/lib/room/types";
import { supabaseServer } from "@/lib/supabase/server";
import { LoadResults } from "./LoadResults";

export const dynamic = "force-dynamic";

export default async function ResultsPage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params, "admin");
  const supabase = await supabaseServer(game.id);
  const [players, room] = await Promise.all([supabase.rpc("player_list"), supabase.rpc("room_state")]);
  if (!players.data || !room.data) throw new Error("Couldn't load the league.");
  const list = players.data as ListedPlayer[];
  return (
    <LoadResults
      gameId={game.id}
      players={list.map(({ id, name, is_overseas }) => ({ id, name, is_overseas }))}
      teams={(room.data as RoomState).squads.map((s) => s.franchise_code)}
      alreadyOwned={list.filter((p) => p.owner_id).length}
    />
  );
}

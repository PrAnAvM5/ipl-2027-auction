import { requireGame } from "@/lib/me";
import type { ListedPlayer } from "@/lib/room/players";
import { supabaseServer } from "@/lib/supabase/server";
import type { AdminGame } from "../types";
import { LoadSquads } from "./LoadSquads";

export const dynamic = "force-dynamic";

export default async function SquadsPage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params, "admin");
  const supabase = await supabaseServer(game.id);
  const [players, admin] = await Promise.all([supabase.rpc("player_list"), supabase.rpc("admin_game")]);
  if (!players.data || !admin.data) throw new Error("Couldn't load the game.");
  return (
    <LoadSquads
      gameId={game.id}
      gameName={game.name}
      backup={(admin.data as AdminGame).backup?.reason ?? null}
      players={(players.data as ListedPlayer[]).map(({ id, name, is_overseas, is_capped }) => ({ id, name, is_overseas, is_capped }))}
      teams={(admin.data as AdminGame).teams.map((t) => ({ code: t.code, players: t.players }))}
    />
  );
}

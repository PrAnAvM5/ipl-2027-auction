import { requireGame } from "@/lib/me";
import type { RoomState } from "@/lib/room/types";
import { supabaseServer } from "@/lib/supabase/server";
import { Room } from "./Room";

export const dynamic = "force-dynamic";

export default async function GamePage({ params }: { params: Promise<{ game: string }> }) {
  const game = await requireGame(params);
  const { data, error } = await (await supabaseServer(game.id)).rpc("room_state");
  if (error || !data) throw new Error(`room_state failed: ${error?.message ?? "no data"}`);
  return <Room initial={data as RoomState} game={game} />;
}

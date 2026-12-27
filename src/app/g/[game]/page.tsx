import { openGame } from "@/lib/me";
import { FirstData } from "@/lib/season/first";
import { Room } from "./Room";

export const dynamic = "force-dynamic";

export default async function GamePage({ params }: { params: Promise<{ game: string }> }) {
  const { game, room, first } = await openGame(params);
  return (
    <div data-colour={game.colour}>
      <FirstData value={first}><Room initial={room} game={game} /></FirstData>
    </div>
  );
}

import { requireGame } from "@/lib/me";

/** Gives everything inside a game that game's colour. */
export default async function GameLayout({ children, params }: { children: React.ReactNode; params: Promise<{ game: string }> }) {
  const game = await requireGame(params);
  return <div data-colour={game.colour}>{children}</div>;
}

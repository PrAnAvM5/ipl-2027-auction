export type View = "leaderboard" | "matches" | "auction" | "squad" | "more" | "players" | "rulebook" | "trades";
const VIEWS = new Set<string>(["leaderboard", "matches", "auction", "squad", "more", "players", "rulebook", "trades"]);

/** "trades/GT" is the trades page with the form for GT open. */
export function parseView(hash: string, first: View): { view: View; part: string } {
  const [view, part = ""] = hash.split("/");
  return VIEWS.has(view) ? { view: view as View, part } : { view: first, part: "" };
}

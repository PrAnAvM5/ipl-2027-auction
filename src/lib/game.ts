export const COLOURS = ["yellow", "blue", "violet", "green", "orange"] as const;
export type Colour = (typeof COLOURS)[number];

/** The game a page is about: "/g/2/admin" -> 2. Null on pages outside a game. */
export function gameIdFrom(path: string): number | null {
  const m = path.match(/^\/g\/(\d{1,9})(?:\/|$)/);
  return m ? Number(m[1]) : null;
}

/** Where sign-in may send someone afterwards. Only invite links, so nobody can be sent to another site. */
export function safeNext(next: string | null | undefined): string {
  return next && /^\/join\/[0-9a-f]{32}$/.test(next) ? next : "/";
}

export interface GameHeader {
  id: number;
  name: string;
  colour: Colour;
  participant_id: string | null;
  team: string | null;
  is_admin: boolean;
  is_owner: boolean;
  /** Asked to leave, waiting for an admin. */
  leaving: boolean;
  /** The run of the bots page that made this game, on staging. */
  bots: number | null;
}
export interface HomeGame {
  id: number;
  bots: number | null;
  name: string;
  colour: Colour;
  team: string | null;
  is_admin: boolean;
  phase: string;
  open_room: "marquee" | "main" | null;
  teams: number;
  points: number | null;
  rank: number | null;
  requests: number;
  /** People who asked to leave, for admins. */
  leaving: number;
  playing_next: string[];
}
export interface HomeState {
  is_owner: boolean;
  /** The owner, on staging: he can let bots play. */
  bots: boolean;
  games: HomeGame[];
  next_match: { home: string; away: string; starts_at: string; venue: string | null } | null;
  waiting: { game: string; code: string }[];
}

/** What a game is doing right now, in a few words. */
export function stageOf(g: Pick<HomeGame, "phase" | "open_room" | "teams">): string {
  if (g.open_room) return g.open_room === "marquee" ? "Marquee set on now" : "Auction on now";
  if (g.phase === "season" || g.phase === "trade_window") return "Season";
  if (!g.teams) return "New, nobody has joined yet";
  return g.phase === "auction" ? "Between auctions" : "Before the auction";
}

export const ordinal = (n: number) => {
  const t = n % 100;
  return `${n}${t >= 11 && t <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};

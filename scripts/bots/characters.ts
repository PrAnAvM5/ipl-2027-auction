// Who the bots are. Shared by the runner and its tests; the page has the same list in src/lib/bots.ts.
export type Goal = "retentions" | "marquee" | "auction" | "trades" | "season" | "all";
export interface Setup {
  games: number; me: string | null; teams: { code: string; style: string }[];
  /** 0 to 100 each. */
  spend: number; chance: number; mischief: number;
  speed: "fast" | "normal" | "slow"; season: number; seed: number;
}
/** greed: how much of a player's worth it pays. stars: love for the big names. lazy: how often it doesn't react. */
export interface Char { greed: number; stars: number; lazy: number }
export const STYLES: Record<string, Char> = {
  steady: { greed: 1, stars: 1, lazy: 0.1 }, stars: { greed: 1.2, stars: 1.5, lazy: 0.1 }, bargains: { greed: 0.75, stars: 0.6, lazy: 0.1 },
  everyone: { greed: 1.05, stars: 1, lazy: 0 }, young: { greed: 0.95, stars: 0.7, lazy: 0.1 }, early: { greed: 1.4, stars: 1.2, lazy: 0.05 },
  busy: { greed: 0.9, stars: 1, lazy: 0.75 },
};
/** The same seed gives the same numbers every time. */
export function dice(seed: string): () => number {
  let a = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { a = Math.imul(a ^ seed.charCodeAt(i), 3432918353); a = (a << 13) | (a >>> 19); }
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function charOf(style: string, s: Pick<Setup, "spend" | "chance">, rng: () => number): Char {
  const names = Object.keys(STYLES), c = STYLES[style] ?? STYLES[names[Math.floor(rng() * names.length)]];
  return { greed: c.greed * (0.6 + (0.8 * s.spend) / 100), stars: c.stars, lazy: Math.min(0.9, c.lazy + (rng() * s.chance) / 1000) };
}
export const reached = (g: Goal) => ({ retentions: "the retentions", marquee: "the marquee set", auction: "the end of the auction", trades: "the trades", season: "the start of the season", all: "the end of the season" })[g];
/** Answers that are part of playing: someone else was faster, or the money is gone. */
export const FINE = new Set(["bid_too_low", "already_leading", "lot_not_open", "time_up", "insufficient_purse", "squad_full", "overseas_full", "not_live", "already_changed", "not_paused", "already_paused", "nothing_to_undo", "no_rtm_offer", "not_raise_stage", "not_decide_stage", "not_buyer", "not_rtm_holder", "too_fast", "lot_in_progress", "room_closed"]);

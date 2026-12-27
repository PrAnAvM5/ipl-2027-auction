import last from "./last-season.json" with { type: "json" };

/** A player's IPL 2026 in a few numbers. */
export interface Figures {
  matches: number;
  runs: number;
  /** Runs per 100 balls, or null when he faced fewer than 10. */
  strike_rate: number | null;
  wickets: number;
  /** Runs given per over, or null when he bowled fewer than 2. */
  economy: number | null;
}
type Row = [matches: number, runs: number, strikeRate: number | null, wickets: number, economy: number | null];

/** Null for someone who didn't play that season. Match data: Cricsheet. */
export function figuresOf(name: string, rows = last as unknown as Record<string, Row>): Figures | null {
  const r = Object.hasOwn(rows, name) ? rows[name] : null;
  return r ? { matches: r[0], runs: r[1], strike_rate: r[2], wickets: r[3], economy: r[4] } : null;
}

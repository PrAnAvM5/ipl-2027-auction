import last from "./last-season.json" with { type: "json" };

/** A player's latest season in a few numbers: IPL when he ever played there, otherwise his latest T20 league. */
export interface Figures {
  /** "IPL 2026", "IPL 2024", "SMAT 2026". */
  season: string;
  matches: number;
  runs: number;
  /** Runs per 100 balls, or null when he faced fewer than 10. */
  strike_rate: number | null;
  wickets: number;
  /** Runs given per over, or null when he bowled fewer than 2. */
  economy: number | null;
}
type Row = [season: string, matches: number, runs: number, strikeRate: number | null, wickets: number, economy: number | null];

/** Null for someone without a recorded T20. Match data: Cricsheet. */
export function figuresOf(name: string, rows = last as unknown as Record<string, Row>): Figures | null {
  const r = Object.hasOwn(rows, name) ? rows[name] : null;
  return r ? { season: r[0], matches: r[1], runs: r[2], strike_rate: r[3], wickets: r[4], economy: r[5] } : null;
}

/** Whether his wickets say more about him than his runs. */
export const bowls = (role: string, f: Figures) => role === "Bowler" || (role === "All-rounder" && f.wickets >= f.runs / 20);

/** One line where there is room: "270 runs, IPL 2026", for an all-rounder both: "270 runs, 12 wickets, IPL 2026". */
export function longFigures(name: string, role: string): string | null {
  const f = figuresOf(name);
  if (!f) return null;
  const runs = `${f.runs} run${f.runs === 1 ? "" : "s"}`, wickets = `${f.wickets} wicket${f.wickets === 1 ? "" : "s"}`;
  return `${role === "All-rounder" ? `${runs}, ${wickets}` : bowls(role, f) ? wickets : runs}, ${f.season}`;
}

/** One line for a small sticker: "412 runs, IPL 26". */
export function shortFigures(name: string, role: string): string | null {
  const f = figuresOf(name);
  return f && `${bowls(role, f) ? `${f.wickets} wkts` : `${f.runs} runs`}, ${f.season.replace(/ 20(\d\d)$/, " $1")}`;
}

const LEAGUES: Record<string, string> = { SMAT: "Syed Mushtaq Ali Trophy", BBL: "Big Bash", CPL: "Caribbean Premier League", PSL: "Pakistan Super League", T20I: "T20 internationals" };
/** "SMAT 2026" as people say it: "Syed Mushtaq Ali Trophy 2026". */
export const fullSeason = (season: string) => season.replace(/^\S+/, (l) => LEAGUES[l] ?? l);

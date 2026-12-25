export interface TeamForecast {
  team: string;
  mean: number;
  p10: number;
  p90: number;
  p_first: number;
}
export interface PlayerForecast {
  team: string;
  player: string;
  mean: number;
  p10: number;
  p90: number;
  injury_risk: { prob_miss_start: number; matches_missed: number } | null;
}
export interface Forecast {
  teams: TeamForecast[];
  players: PlayerForecast[] | null;
  loaded_at: string;
  /** Trades agreed after this forecast was made. */
  trades_since: number;
  /** There is an earlier one to go back to. Main admin only. */
  previous: boolean;
  /** A match was played in the last two weeks. */
  playing: boolean;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Takes what the app needs out of the projection file, or explains what is wrong with it. */
export function readForecast(text: string, leagueTeams: string[]): { ok: { teams: TeamForecast[]; players: PlayerForecast[] } } | { error: string } {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    return { error: "This isn’t complete JSON. Copy the whole text, or pick the file ending in .json." };
  }
  // The projection file, or the shorter file this app saves itself.
  const board = d?.scenarios?.base?.leaderboard ?? d?.teams;
  if (!Array.isArray(board) || !Array.isArray(d.players)) return { error: "This file has no team and player projections in it." };
  const good = (x: Record<string, unknown>) => leagueTeams.includes(x.team as string) && isNum(x.mean) && isNum(x.p10) && isNum(x.p90);
  if (board.length !== leagueTeams.length || !board.every((t) => good(t) && isNum(t.p_first)) || new Set(board.map((t) => t.team)).size !== board.length)
    return { error: "The team projections don’t match this league’s teams." };
  if (!d.players.length || !d.players.every((p: Record<string, unknown>) => good(p) && typeof p.player === "string"))
    return { error: "Some player projections are incomplete." };
  return {
    ok: {
      teams: board.map(({ team, mean, p10, p90, p_first }) => ({ team, mean, p10, p90, p_first })),
      players: d.players.map(({ team, player, mean, p10, p90, injury_risk }: PlayerForecast) => ({
        team, player: player.replace(/ \(replaces .*\)$/, ""), mean, p10, p90, injury_risk: injury_risk ?? null,
      })),
    },
  };
}

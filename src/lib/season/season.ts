import type { Breakdown } from "../scoring/dream11.ts";

export interface BoardRow {
  participant_id: string;
  points: number;
  last_day_points: number;
  surges_left: number;
  kills_left: number;
  /** Disqualified: listed last, without a place. */
  out: boolean;
}
export interface Leaderboard {
  matches_done: number;
  last_day: string | null;
  /** Matches whose points come from a scorecard and still miss dot balls. */
  provisional: Pick<Match, "match_no" | "stage" | "home" | "away">[];
  rows: BoardRow[];
}
export interface TeamPlayer {
  player_id: number;
  name: string;
  ipl_team: string;
  matches: number;
  points: number;
  owned: boolean;
}
export interface Match {
  id: number;
  match_no: number | null;
  stage: string | null;
  home: string;
  away: string;
  starts_at: string;
  venue: string | null;
  status: "scheduled" | "done" | "abandoned";
  provisional: boolean;
  locked: boolean;
  unlinked: { id: string; name: string; team: string }[];
  cards: { participant_id: string; kind: "surge" | "kill"; target: string | null }[];
  totals: Record<string, number>;
}
export interface MatchPlayer {
  player_id: number;
  name: string;
  ipl_team: string;
  owner_id: string | null;
  killed: boolean;
  /** The rest is only there once the match is finished. */
  surged?: boolean;
  corrected?: boolean;
  base?: number;
  calculated?: number | null;
  points?: number;
  breakdown?: Breakdown | null;
}

/** "Match 12, RCB v GT" */
export const matchName = (m: Pick<Match, "match_no" | "stage" | "home" | "away">) => [m.stage ?? (m.match_no ? `Match ${m.match_no}` : null), `${m.home} v ${m.away}`].filter(Boolean).join(", ");
/** "Provisional: Match 12, RCB v GT. Dot balls…", or null when every point is final. */
export function provisionalLine(list: Leaderboard["provisional"] | undefined): string | null {
  if (!list?.length) return null;
  const names = list.length > 3 ? `the last ${list.length} matches` : list.map(matchName).join("; ");
  return `Provisional score for ${names}. Dot balls are still to come, so bowlers will get more.`;
}

/** Position on the table; teams level on points share it. */
export const rankOf = (rows: BoardRow[], i: number) => rows.findIndex((r) => r.points === rows[i].points) + 1;

/** Power Surge and Kill Switch close one hour before the start. */
export const closesAt = (startsAt: string) => new Date(new Date(startsAt).getTime() - 3_600_000);

const LABEL: Record<keyof Breakdown, string> = {
  lineup: "played", runs: "runs", boundaries: "boundaries", milestone: "milestone", duck: "duck", strike_rate: "strike rate",
  wickets: "wickets", bowled_lbw: "bowled/LBW", wicket_bonus: "wicket bonus", dots: "dot balls", maidens: "maidens", economy: "economy",
  catches: "catches", stumpings: "stumpings", run_outs: "run-outs",
};
/** "runs 75, boundaries 54, strike rate 6" */
export const explainPoints = (b: Breakdown | null | undefined) =>
  (Object.keys(LABEL) as (keyof Breakdown)[]).filter((k) => b?.[k]).map((k) => `${LABEL[k]} ${b![k]}`).join(", ");

const ERRORS: Record<string, string> = {
  too_late: "Too late: this closes one hour before the match.",
  none_left: "You have none left.",
  already_declared: "You’ve already used a Power Surge on this match.",
  already_targeted: "Another team got to that player first. Pick someone else.",
  team_out: "Your team is out of the game.",
  own_player: "You can’t use it on your own player.",
  not_in_this_match: "He isn’t in this match.",
  nobody_owns_him: "Nobody owns him.",
  season_not_started: "This opens once the auction is finished.",
  no_backup: "There’s nothing to go back to yet.",
  has_power_cards: "One of these matches already has a Power Surge or Kill Switch on it, so its teams can’t change.",
  already_linked: "He’s already linked to another name.",
  owner_only: "Only the person who runs the app can do this.",
  no_team: "You don’t have a team in this game.",
  admin_only: "Only admins can do this.",
};
export const explainSeason = (message: string | undefined) => ERRORS[message ?? ""] ?? "That didn’t go through. Check your connection and try again.";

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
  /** Finished matches where an owned player very likely played, but has no points. */
  gaps: Gap[];
  rows: BoardRow[];
}
export interface Gap {
  match_id: number;
  match_no: number | null;
  stage: string | null;
  home: string;
  away: string;
  participant_id: string;
  player_id: number;
  player: string;
  why: "name" | "card" | "team";
}
export interface TeamPlayer {
  player_id: number;
  name: string;
  ipl_team: string;
  role: string;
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
  gaps: Gap[];
  /** No points after 12 hours, or not final after 5 days. */
  late: boolean;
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
/** Null when every point is final. */
export function provisionalLine(list: Leaderboard["provisional"] | undefined): string | null {
  if (!list?.length) return null;
  const names = list.length > 3 ? `the last ${list.length} matches` : list.map(matchName).join("; ");
  return `Provisional score for ${names}.`;
}

export type Standing = "final" | "provisional" | "incomplete" | "late" | "abandoned" | "soon";
/** How much a match's points can be trusted. Final only when nobody is missing. */
export function standing(m: Pick<Match, "status" | "provisional" | "gaps" | "late">): Standing {
  if (m.status === "abandoned") return "abandoned";
  if (m.status === "scheduled") return m.late ? "late" : "soon";
  if (m.provisional) return "provisional";
  return m.gaps.length ? "incomplete" : "final";
}
export const WHY: Record<Gap["why"], string> = {
  name: "the match data has a player who looks like him, under a name we don’t know",
  card: "he was on the scorecard, but isn’t in the match data",
  team: "the match data has fewer than eleven players of his IPL team",
};
/** The page numbers to show: the first, the last, and those around the current one. 0 is a gap. */
export function pageNumbers(page: number, pages: number): number[] {
  const near = Array.from({ length: pages }, (_, i) => i + 1).filter((n) => n === 1 || n === pages || Math.abs(n - page) <= 1);
  return near.flatMap((n, i) => (i && n - near[i - 1] > 1 ? [0, n] : [n]));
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

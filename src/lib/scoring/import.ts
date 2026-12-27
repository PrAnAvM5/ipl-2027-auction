import { type Breakdown, type CricsheetMatch, score, statLines } from "./dream11.ts";

export interface LeaguePlayer {
  id: number;
  name: string;
  role: string;
  ipl_team: string;
  cricsheet_id: string | null;
}
export interface ImportMatch {
  cricsheet_id: string;
  date: string;
  match_no: number | null;
  stage: string | null;
  teams: string[];
  abandoned: boolean;
  players: { player_id: number; points: number; breakdown: Breakdown }[];
  unlinked: { id: string; name: string; team: string }[];
}

export const TEAM: Record<string, string> = {
  "Chennai Super Kings": "CSK", "Delhi Capitals": "DC", "Gujarat Titans": "GT", "Kolkata Knight Riders": "KKR",
  "Lucknow Super Giants": "LSG", "Mumbai Indians": "MI", "Punjab Kings": "PBKS", "Rajasthan Royals": "RR",
  "Royal Challengers Bengaluru": "RCB", "Sunrisers Hyderabad": "SRH",
};

export const isIpl = (m: CricsheetMatch, season: string) =>
  m.info.event?.name === "Indian Premier League" && String(m.info.season) === season;

/** Turns one Cricsheet file into what the database stores. Players are matched by id, never by name. */
export function toImport(cricsheetId: string, m: CricsheetMatch, league: LeaguePlayer[]): ImportMatch {
  const teams = m.info.teams.map((t) => {
    if (!TEAM[t]) throw new Error(`Unknown team "${t}" in match ${cricsheetId}`);
    return TEAM[t];
  });
  const teamOf = new Map(Object.entries(m.info.players).flatMap(([t, names]) => names.map((n) => [n, TEAM[t]] as const)));
  const byId = new Map(league.filter((p) => p.cricsheet_id).map((p) => [p.cricsheet_id!, p]));
  const out: ImportMatch = {
    cricsheet_id: cricsheetId, date: m.info.dates[0], match_no: m.info.event?.match_number ?? null, stage: m.info.event?.stage ?? null,
    teams, abandoned: m.info.outcome.result === "no result", players: [], unlinked: [],
  };
  for (const line of statLines(m)) {
    const p = byId.get(line.id);
    if (p) out.players.push({ player_id: p.id, ...score(line, p.role) });
    else out.unlinked.push({ id: line.id, name: line.name, team: teamOf.get(line.name)! });
  }
  return out;
}

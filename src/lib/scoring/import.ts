import { alike, plain } from "./names.ts";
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
  /** Took part, but his Cricsheet id belongs to nobody in the app. `maybe`: players of ours he could well be. */
  unlinked: { id: string; name: string; team: string; maybe: number[] }[];
  /** How many of each team took part. Fewer than eleven means the file isn't complete. */
  headcount: Record<string, number>;
  /** Players whose IPL team in the file isn't the one we have. */
  moved: string[];
}

export const TEAM: Record<string, string> = {
  "Chennai Super Kings": "CSK", "Delhi Capitals": "DC", "Gujarat Titans": "GT", "Kolkata Knight Riders": "KKR",
  "Lucknow Super Giants": "LSG", "Mumbai Indians": "MI", "Punjab Kings": "PBKS", "Rajasthan Royals": "RR",
  "Royal Challengers Bengaluru": "RCB", "Sunrisers Hyderabad": "SRH",
};

export const isIpl = (m: CricsheetMatch, season: string) =>
  m.info.event?.name === "Indian Premier League" && String(m.info.season) === season;

/** Cricsheet writes "V Kohli". The same last name and first letter is enough to ask a person to look. */
function couldBe(theirs: string, ours: string): boolean {
  const [a, b] = [plain(theirs), plain(ours)], last = (s: string) => s.split(" ").at(-1);
  return a === b || alike(a, b) || (a[0] === b[0] && last(a) === last(b));
}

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
    teams, abandoned: m.info.outcome.result === "no result", players: [], unlinked: [], moved: [],
    headcount: Object.fromEntries(Object.entries(m.info.players).map(([t, names]) => [TEAM[t], names.length])),
  };
  for (const line of statLines(m)) {
    const p = byId.get(line.id);
    const team = teamOf.get(line.name)!;
    if (p) {
      out.players.push({ player_id: p.id, ...score(line, p.role) });
      if (p.ipl_team !== team) out.moved.push(`${p.name} played for ${team}, not ${p.ipl_team}`);
    } else out.unlinked.push({ id: line.id, name: line.name, team, maybe: league.filter((x) => !x.cricsheet_id && x.ipl_team === team && couldBe(line.name, x.name)).map((x) => x.id) });
  }
  return out;
}

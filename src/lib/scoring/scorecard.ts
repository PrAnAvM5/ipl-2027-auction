import { type Line, score } from "./dream11.ts";
import { type LeaguePlayer, TEAM } from "./import.ts";

/** What we use of one CricketData scorecard (api.cricapi.com, match_scorecard). It has no dot balls. */
export interface Scorecard {
  name: string;
  dateTimeGMT: string;
  teams: string[];
  matchEnded?: boolean;
  score?: { r: number; w: number; o: number; inning: string }[];
  scorecard?: {
    inning: string;
    batting?: { batsman: { name: string }; "dismissal-text"?: string; r: number; b: number; "4s": number; "6s": number }[];
    bowling?: { bowler: { name: string }; o: number; m: number; r: number; w: number }[];
    catching?: { catcher?: { name?: string }; catch?: number; cb?: number; stumped?: number; runout?: number }[];
  }[];
}
export interface ProvisionalMatch {
  date: string;
  starts_at: string;
  stage: string | null;
  teams: [string, string];
  players: { player_id: number; points: number; breakdown: object }[];
}

const plain = (s: string) => s.normalize("NFD").toLowerCase().replace(/[^a-z ]/g, "").replace(/ +/g, " ").trim();
const ballsIn = (overs: number) => Math.floor(overs + 1e-9) * 6 + Math.round((overs % 1) * 10);
const NOT_OUT = /^(|not out|batting|retired hurt.*|retired not out.*|did not bat|absent.*)$/;

/** How many letters to change, add or drop to get from one to the other. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** The same person spelled differently: "Varun Chakaravarthy", "Auqib Nabi Dar". */
function alike(a: string, b: string): boolean {
  const [x, y] = [a.split(" "), b.split(" ")], [few, many] = x.length <= y.length ? [x, y] : [y, x];
  if (few.length > 1 && few.every((w) => many.includes(w))) return true;
  return Math.min(a.length, b.length) >= 8 && x[0][0] === y[0][0] && apart(a, b) <= 2;
}

/** Links the names on a card to our players of these two IPL teams. A name that fits nobody, or two people, stays out. */
export function linkNames(names: string[], league: LeaguePlayer[]): { ids: Map<string, LeaguePlayer>; unknown: string[] } {
  const ids = new Map<string, LeaguePlayer>(), free = new Set(league);
  for (const n of names) {
    const p = league.find((x) => plain(x.name) === plain(n));
    if (p) { ids.set(n, p); free.delete(p); }
  }
  const rest = names.filter((n) => !ids.has(n));
  for (const n of rest) {
    const fits = [...free].filter((p) => alike(plain(n), plain(p.name)));
    if (fits.length === 1 && rest.filter((o) => alike(plain(o), plain(fits[0].name))).length === 1) ids.set(n, fits[0]);
  }
  return { ids, unknown: names.filter((n) => !ids.has(n)) };
}

/** Points without dot balls for one finished match, or the reason why the card can't be used (yet). */
export function toProvisional(card: Scorecard, league: LeaguePlayer[]): { match: ProvisionalMatch; unknown: string[] } | { problem: string } {
  const teams = card.teams.map((t) => TEAM[t]);
  if (teams.length !== 2 || teams.some((t) => !t)) return { problem: `unknown teams ${card.teams.join(", ")}` };
  if (!card.matchEnded) return { problem: "not finished" };
  const innings = (card.scorecard ?? []).filter((i) => !/super/i.test(i.inning)), totals = (card.score ?? []).filter((s) => !/super/i.test(s.inning));
  if (innings.length !== 2 || totals.length !== 2) return { problem: `${innings.length} innings` }; // washed out: Cricsheet or an admin decides
  const lines = new Map<string, Line>(), subs = new Set<string>();
  const of = (name: string) => {
    const l = lines.get(name) ?? { id: "", name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, legal_balls: 0, conceded: 0, dots: 0, maidens: 0,
      wickets: 0, bowled_lbw: 0, catches: 0, stumpings: 0, direct_run_outs: 0, shared_run_outs: 0 };
    lines.set(name, l);
    return l;
  };
  for (const [k, inn] of innings.entries()) {
    const batting = inn.batting ?? [], bowling = inn.bowling ?? [], outs = batting.filter((b) => !NOT_OUT.test((b["dismissal-text"] ?? "").trim().toLowerCase()));
    // A card that is still being filled in doesn't add up.
    const total = totals.find((t) => t.inning === inn.inning) ?? totals[k];
    if (bowling.reduce((n, b) => n + ballsIn(b.o), 0) !== ballsIn(total.o)) return { problem: `overs don't add up in ${inn.inning}` };
    if (outs.length < total.w) return { problem: `wickets don't add up in ${inn.inning}` };
    if (batting.reduce((n, b) => n + b.r, 0) > total.r) return { problem: `runs don't add up in ${inn.inning}` };
    for (const b of batting) Object.assign(of(b.batsman.name), { runs: b.r, balls: b.b, fours: b["4s"], sixes: b["6s"], out: outs.includes(b) });
    for (const b of bowling) Object.assign(of(b.bowler.name), { legal_balls: ballsIn(b.o), conceded: b.r, maidens: b.m, wickets: b.w });
    const runOuts = new Map<string, { direct: number; shared: number }>();
    for (const b of outs) {
      const text = b["dismissal-text"]!.trim();
      for (const s of text.matchAll(/\(sub\)\s*([^/()]+?)(?= b |[/)]|$)/gi)) subs.add(plain(s[1]));
      const by = text.match(/^(?:b|lbw b) (.+)$/i)?.[1];
      const bowler = by && bowling.find((x) => plain(x.bowler.name) === plain(by));
      if (bowler) of(bowler.bowler.name).bowled_lbw++;
      const who = text.match(/^run out \((.+)\)$/i)?.[1].split("/").map((n) => n.replace(/\(sub\)/gi, "").trim()).filter(Boolean) ?? [];
      for (const n of who.slice(-2)) {
        const x = runOuts.get(plain(n)) ?? { direct: 0, shared: 0 };
        runOuts.set(plain(n), who.length === 1 ? { ...x, direct: x.direct + 1 } : { ...x, shared: x.shared + 1 });
      }
    }
    for (const c of inn.catching ?? []) {
      const name = c.catcher?.name;
      if (!name || (subs.has(plain(name)) && !lines.has(name))) continue; // a substitute fielder earns nothing
      const l = of(name), direct = Math.min(runOuts.get(plain(name))?.direct ?? 0, c.runout ?? 0);
      l.catches += (c.catch ?? 0) + (c.cb ?? 0);
      l.stumpings += c.stumped ?? 0;
      l.direct_run_outs += direct;
      l.shared_run_outs += (c.runout ?? 0) - direct;
    }
  }
  const { ids, unknown } = linkNames([...lines.keys()], league.filter((p) => teams.includes(p.ipl_team)));
  const start = new Date(`${card.dateTimeGMT.replace(/Z$/, "")}Z`);
  return {
    match: {
      date: new Date(start.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10), starts_at: start.toISOString(),
      stage: /, (Final|Qualifier \d|Eliminator)\b/i.exec(card.name)?.[1] ?? null, teams: teams as [string, string],
      players: [...ids].map(([n, p]) => ({ player_id: p.id, ...score(lines.get(n)!, p.role) })),
    },
    unknown,
  };
}

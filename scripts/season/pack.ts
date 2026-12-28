// A real season for the bot games, small enough to keep in the repository: who played, his points, and why.
// A player who has changed IPL team since plays his n-th match for the team he is with now, so squads and matches agree.
import { readFileSync, writeFileSync } from "node:fs";
const [file, year, out] = process.argv.slice(2);
interface M { date: string; teams: [string, string]; abandoned: boolean; stage: string | null; match_no: number | null; players: { player_id: number; points: number; breakdown?: Record<string, number> }[] }
const { matches, league } = JSON.parse(readFileSync(file, "utf8")) as { matches: M[]; league: [number, string][] };
const [head, ...rows] = readFileSync("data/players_2027.csv", "utf8").trim().split(/\r?\n/).map((l) => l.split(","));
const team = new Map(rows.map((r) => [r[head.indexOf("name")], r[head.indexOf("ipl_team")]])), name = new Map(league);
const of = new Map<string, number[]>(); matches.forEach((m, i) => m.teams.forEach((t) => of.set(t, [...(of.get(t) ?? []), i])));
const list = matches.map((m, i) => ({ no: i + 1, stage: m.stage, date: m.date, home: m.teams[0], away: m.teams[1], abandoned: m.abandoned, players: [] as [string, number, object][] }));
let moved = 0, dropped = 0;
for (const id of new Set(matches.flatMap((m) => m.players.map((p) => p.player_id)))) {
  const n = name.get(id)!, now = team.get(n)!, games = matches.flatMap((m, i) => m.players.filter((p) => p.player_id === id).map((p) => ({ i, p })));
  // The team he played for: the one that is in all his matches.
  const old = [...of.keys()].find((t) => games.every((g) => matches[g.i].teams.includes(t))) ?? now;
  for (const g of games) {
    const nth = of.get(old)!.indexOf(g.i), at = old === now ? g.i : of.get(now)?.[nth];
    if (old !== now) moved++;
    if (at === undefined || list[at].abandoned) { dropped++; continue; }
    list[at].players.push([n, g.p.points, g.p.breakdown ?? {}]);
  }
}
for (const m of list) m.players.sort((a, b) => a[0].localeCompare(b[0]));
const text = JSON.stringify({ season: Number(year), source: "Cricsheet (cricsheet.org), points by our own scoring", matches: list });
writeFileSync(out, text);
console.log(`PACK ${year}: ${list.length} matches, ${list.filter((m) => m.abandoned).length} abandoned, ${list.reduce((s, m) => s + m.players.length, 0)} scores, ${moved} moved, ${dropped} dropped, teams ${[...of.keys()].join(" ")}, fewest ${Math.min(...list.filter((m) => !m.abandoned).map((m) => m.players.length))}, ${text.length} bytes`);

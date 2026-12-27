// Scores IPL 2026 the way Dream11's season page seems to: bands that end just below the next number, byes and leg byes are
// no dots, bowlers get strike-rate points and ducks, and a substitute's catch counts. If all players come out exactly, the
// match data and our counting are right, and only those few choices differ from the official rules.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl } from "../../src/lib/scoring/import.ts";
const dir = process.argv[2];
const theirs = JSON.parse(readFileSync("tests/fixtures/dream11_ipl_2026.json", "utf8")).season as [string, number, number, number, number, number][];
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r.name, r.cricsheet_id]));
const sr = (x: number) => (x >= 170 ? 6 : x >= 150 ? 4 : x >= 130 ? 2 : x >= 70 ? 0 : x >= 60 ? -2 : x >= 50 ? -4 : -6), er = (e: number) => (e < 5 ? 6 : e < 6 ? 4 : e < 7 ? 2 : e < 10 ? 0 : e < 11 ? -2 : e < 12 ? -4 : -6);
const got = new Map<string, number[]>(), edge: Record<string, number> = {}; let lines = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch; if (!isIpl(m, "2026")) continue;
  const reg = m.info.registry.people, bye = new Map<string, number>(), sub = new Map<string, number>();
  for (const i of m.innings) if (!i.super_over) for (const o of i.overs ?? []) for (const d of o.deliveries) {
    const e = d.extras ?? {}; if (!e.wides && !e.noballs && !d.runs.batter && d.runs.total) bye.set(d.bowler, (bye.get(d.bowler) ?? 0) + 1);
    for (const w of d.wickets ?? []) if (w.kind === "caught") for (const x of w.fielders ?? []) if (x.substitute && x.name) sub.set(x.name, (sub.get(x.name) ?? 0) + 1);
  }
  for (const [n, c] of sub) { const g = got.get(reg[n]) ?? [0, 0, 0]; g[2] += 8 * c; got.set(reg[n], g); }
  for (const l of statLines(m)) {
    lines++; const b = score(l, "Batter").breakdown, g = got.get(l.id) ?? [0, 0, 0];
    const s = l.balls >= 10 ? (l.runs / l.balls) * 100 : null, e = l.legal_balls >= 12 ? (l.conceded / l.legal_balls) * 6 : null;
    if (s !== null && sr(s) !== (b.strike_rate ?? 0)) edge[`strike rate ${s}`] = (edge[`strike rate ${s}`] ?? 0) + 1;
    if (e !== null && er(e) !== (b.economy ?? 0)) edge[`economy ${e}`] = (edge[`economy ${e}`] ?? 0) + 1;
    g[0] += (b.runs ?? 0) + (b.boundaries ?? 0) + (b.milestone ?? 0) + (b.duck ?? 0) + (s === null ? 0 : sr(s));
    g[1] += (b.wickets ?? 0) + (b.bowled_lbw ?? 0) + (b.wicket_bonus ?? 0) + (b.dots ?? 0) - (bye.get(l.name) ?? 0) + (b.maidens ?? 0) + (e === null ? 0 : er(e));
    g[2] += (b.catches ?? 0) + (b.stumpings ?? 0) + (b.run_outs ?? 0); got.set(l.id, g);
  }
}
let same = 0, all = 0;
for (const [n, , , ...p] of theirs) { const g = got.get(ids.get(n) ?? ""); if (!g) continue; all++; if (p.every((v, i) => v === g[i])) same++; else console.log("WHY", n, p.join("/"), g.join("/")); }
console.log(`WHY with the page's own choices ${same} of ${all} players are equal. Player scores: ${lines}. On an edge: ${JSON.stringify(edge)}`);

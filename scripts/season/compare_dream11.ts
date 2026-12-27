// Compares our IPL 2026 points with the totals Dream11 itself publishes, split into batting, bowling and fielding.
// Dream11's page leaves out the 4 points for a substitute who comes on, so the parts are compared, not the totals.
// Usage: node --experimental-strip-types scripts/season/compare_dream11.ts <folder with Cricsheet json>
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Breakdown, type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl } from "../../src/lib/scoring/import.ts";

const dir = process.argv[2];
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r.name, r.cricsheet_id]));
const roles = new Map(csv("data/players_2027.csv").map((r) => [ids.get(r.name), r.role]));
const theirs = JSON.parse(readFileSync("tests/fixtures/dream11_ipl_2026.json", "utf8")).season as [string, number, number, number, number, number][];
const PARTS: (keyof Breakdown)[][] = [["runs", "boundaries", "milestone", "duck", "strike_rate"], ["wickets", "bowled_lbw", "wicket_bonus", "dots", "maidens", "economy"], ["catches", "stumpings", "run_outs"]];

const ours = new Map<string, { n: number; parts: number[]; washedOut: number[]; other: number[] }>();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch;
  if (!isIpl(m, "2026")) continue;
  const off = m.info.outcome.result === "no result";
  for (const l of statLines(m)) {
    const role = roles.get(l.id) ?? "Batter", x = ours.get(l.id) ?? { n: 0, parts: [0, 0, 0], washedOut: [0, 0, 0], other: [0, 0, 0] };
    const sum = (r: string) => { const b = score(l, r).breakdown; return PARTS.map((p) => p.reduce((n, k) => n + (b[k] ?? 0), 0)); };
    x.n++; sum(role).forEach((n, i) => { x.parts[i] += n; if (off) x.washedOut[i] += n; });
    sum(role === "Bowler" ? "Batter" : "Bowler").forEach((n, i) => (x.other[i] += n));
    ours.set(l.id, x);
  }
}
let same = 0;
for (const [name, n, , ...parts] of theirs) {
  const x = ours.get(ids.get(name) ?? "");
  if (!x) { console.log(`D11 ${name}: not among our players`); continue; }
  if (parts.every((p, i) => p === x.parts[i])) same++;
  else console.log(`D11 ${name}: Dream11 ${parts.join("/")} in ${n}, ours ${x.parts.join("/")} in ${x.n}; without the washed-out match ${x.parts.map((p, i) => p - x.washedOut[i]).join("/")}; if his role were different ${x.other.join("/")}`);
}
console.log(`D11 batting, bowling and fielding points equal to Dream11's page for ${same} of ${theirs.length} players.`);

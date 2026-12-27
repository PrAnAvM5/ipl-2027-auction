// Compares our points with the second calculation for every IPL match Cricsheet has, reports how fast Cricsheet was in
// a season, and writes that season for tests/db/whole-season.test.ts.
// Usage: node --experimental-strip-types scripts/season/prepare.ts <folder> <second.json> <season> <out.json>
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl, type LeaguePlayer, toImport } from "../../src/lib/scoring/import.ts";

const [dir, secondFile, season, out] = process.argv.slice(2);
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r.name, r.cricsheet_id]));
// The database numbers players in the order of this file; the test checks the names again.
const league: LeaguePlayer[] = csv("data/players_2027.csv").map((r, i) => ({ id: i + 1, name: r.name, role: r.role, ipl_team: r.ipl_team, cricsheet_id: ids.get(r.name) || null }));
const role = new Map(league.filter((p) => p.cricsheet_id).map((p) => [p.cricsheet_id!, p.role]));
const second = JSON.parse(readFileSync(secondFile, "utf8")) as Record<string, Record<string, number>>;

let players = 0, matches = 0;
const wrong: string[] = [];
const days = new Map<string, number[]>();
const now = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const id = f.slice(0, -5), m = JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch;
  if (m.info.event?.name !== "Indian Premier League") continue;
  matches++;
  const ours = statLines(m);
  for (const c of Object.keys(second[id] ?? {})) if (!ours.some((l) => l.id === c)) wrong.push(`${id} ${c}: only in the second calculation, ${second[id][c]}`);
  for (const l of ours) {
    players++;
    const a = score(l, role.get(l.id) ?? "Batter").points, b = second[id]?.[l.id];
    if (a !== b) wrong.push(`${id} ${l.name}: ${a} and ${b}`);
  }
  const s = String(m.info.season), d = (Date.parse(m.meta.created) - Date.parse(m.info.dates.at(-1)!)) / 864e5;
  days.set(s, [...(days.get(s) ?? []), d]);
  if (isIpl(m, season)) now.push(toImport(id, m, league));
}
console.log(`Points: ${players} player scores in ${matches} matches worked out twice, ${wrong.length} differ.`);
wrong.slice(0, 20).forEach((w) => console.log("  " + w));
console.log("Days between a match and the date in Cricsheet's file:");
for (const [s, d] of [...days].sort().slice(-5)) { d.sort((a, b) => a - b); console.log(`  ${s}: ${d.length} matches, same day ${d.filter((x) => x === 0).length}, 1 day ${d.filter((x) => x === 1).length}, 2 days ${d.filter((x) => x === 2).length}, 3 or more ${d.filter((x) => x > 2).length}, longest ${d.at(-1)}`); }
now.sort((a, b) => a.date.localeCompare(b.date) || (a.match_no ?? 999) - (b.match_no ?? 999));
const linked = new Set(now.flatMap((m) => m.players.map((p) => p.player_id)));
console.log(`IPL ${season}: ${now.length} matches, ${now.filter((m) => m.abandoned).length} without a result, ${linked.size} of our 249 players took part, ${new Set(now.flatMap((m) => m.unlinked.map((u) => u.id))).size} others did too.`);
writeFileSync(out, JSON.stringify({ league: league.map((p) => [p.id, p.name, p.cricsheet_id]), matches: now, second: Object.fromEntries(now.map((m) => [m.cricsheet_id, second[m.cricsheet_id]])) }));
if (wrong.length) process.exitCode = 1;

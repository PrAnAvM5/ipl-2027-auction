// Adds up one IPL season per player, for the figures on the big sticker in the auction (src/lib/room/last-season.json).
// Usage: node --experimental-strip-types scripts/season/last_season.ts <folder with Cricsheet json> <season>
// Prints one line of JSON: name -> [matches, runs, strike rate, wickets, economy]. Rates are null after too few balls.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl } from "../../src/lib/scoring/import.ts";

const [dir, season] = process.argv.slice(2);
const names = new Map(readFileSync("data/cricsheet_ids.csv", "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split(",")).map(([name, id]) => [id, name]));
const all = new Map<string, { matches: number; runs: number; balls: number; wickets: number; legal: number; conceded: number }>();
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch;
  if (!isIpl(m, season)) continue;
  for (const l of statLines(m)) {
    const name = names.get(l.id);
    if (!name) continue;
    const x = all.get(name) ?? { matches: 0, runs: 0, balls: 0, wickets: 0, legal: 0, conceded: 0 };
    x.matches++; x.runs += l.runs; x.balls += l.balls; x.wickets += l.wickets; x.legal += l.legal_balls; x.conceded += l.conceded;
    all.set(name, x);
  }
}
const round = (n: number, digits: number) => Number(n.toFixed(digits));
const rows = [...all].sort(([a], [b]) => a.localeCompare(b)).map(([name, x]) => [name, [x.matches, x.runs, x.balls < 10 ? null : round((x.runs / x.balls) * 100, 1), x.wickets, x.legal < 12 ? null : round((x.conceded / x.legal) * 6, 2)]]);
console.log("FIGURES " + JSON.stringify(Object.fromEntries(rows)));

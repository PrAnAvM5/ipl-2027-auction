// Stores the scorecards that scripts/fetch_cards.ts got as provisional points. Matches that Cricsheet has already are left alone.
// Usage: DB_URL=... (or SITE_URL=..., from the Scores job) node --experimental-strip-types scripts/store_provisional.ts <folder>
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type LeaguePlayer } from "../src/lib/scoring/import.ts";
import { type ProvisionalMatch, type Scorecard, toProvisional } from "../src/lib/scoring/scorecard.ts";
import { ask, call, needDoor, psql, report, tooOld, viaWebsite } from "./scores_door.ts";

const dir = process.argv[2];
needDoor();
const stateFile = join(dir, "state.json"), state = (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : {}) as { problem?: string | null };
const cards = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".json") && f !== "state.json").map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Scorecard)
  .filter((c) => Date.parse(`${c.dateTimeGMT.replace(/Z$/, "")}Z`) > Date.now() - 10 * 86_400_000);
const done = async (note: string) => { console.log(note); await report("scorecard", !state.problem, state.problem || note); process.exit(0); };
if (!cards.length) await done("No scorecards to store.");
const old = (r: Response) => { if (!tooOld(r)) return; console.log("::notice::The released version has no provisional scores yet. Nothing to do."); process.exit(0); };

let league: LeaguePlayer[];
if (viaWebsite) { const r = await ask("GET"); old(r); if (!r.ok) throw new Error(`The site answered ${r.status}`); league = (await r.json()) as LeaguePlayer[]; }
else league = JSON.parse(psql("-c", "select json_agg(json_build_object('id', id, 'name', name, 'role', role, 'ipl_team', ipl_team, 'cricsheet_id', cricsheet_id)) from players"));

const matches: ProvisionalMatch[] = [];
for (const c of cards) {
  const r = toProvisional(c, league);
  if ("problem" in r) { console.log(`${c.name}: ${r.problem}`); continue; }
  matches.push(r.match);
  if (r.unknown.length) console.log(`${c.name}: not linked to a player of ours: ${r.unknown.join(", ")}`);
}
let stored: string;
if (viaWebsite) { const r = await ask("PUT", matches); old(r); stored = await r.text(); if (!r.ok) throw new Error(`The site answered ${r.status}: ${stored.slice(0, 300)}`); }
else stored = call("_import_provisional", matches);
await done(`${matches.length} scorecards, ${stored} stored as provisional. The others have their final points already.`);

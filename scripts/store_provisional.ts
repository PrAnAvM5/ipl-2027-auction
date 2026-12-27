// Stores the scorecards that scripts/fetch_cards.ts got as provisional points. Matches that Cricsheet has already are left alone.
// Usage: DB_URL=... (or SITE_URL=..., from the Scores job) node --experimental-strip-types scripts/store_provisional.ts <folder>
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type LeaguePlayer } from "../src/lib/scoring/import.ts";
import { type ProvisionalMatch, type Scorecard, toProvisional } from "../src/lib/scoring/scorecard.ts";

const dir = process.argv[2], url = process.env.DB_URL, site = process.env.SITE_URL?.replace(/\/+$/, "");
if (!url && !site) throw new Error("Set DB_URL or SITE_URL");
const cards = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith(".json") && f !== "state.json").map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as Scorecard)
  .filter((c) => Date.parse(`${c.dateTimeGMT.replace(/Z$/, "")}Z`) > Date.now() - 10 * 86_400_000);
if (!cards.length) { console.log("No scorecards to store."); process.exit(0); }

async function viaSite(method: "GET" | "PUT", body?: unknown): Promise<Response> {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: at, ACTIONS_ID_TOKEN_REQUEST_TOKEN: with_ } = process.env;
  if (!at || !with_) throw new Error("No GitHub token: the job needs id-token: write");
  const signed = await fetch(`${at}&audience=${encodeURIComponent(site!)}`, { headers: { Authorization: `Bearer ${with_}` } });
  const { value } = (await signed.json()) as { value: string };
  return fetch(`${site}/api/scores`, { method, headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) });
}
const psql = (...args: string[]) => execFileSync("psql", [url!, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
const old = (r: Response) => { if (r.status !== 404 && r.status !== 405) return; console.log("::notice::The released version has no provisional scores yet. Nothing to do."); process.exit(0); };

let league: LeaguePlayer[];
if (site) { const r = await viaSite("GET"); old(r); if (!r.ok) throw new Error(`The site answered ${r.status}`); league = (await r.json()) as LeaguePlayer[]; }
else league = JSON.parse(psql("-c", "select json_agg(json_build_object('id', id, 'name', name, 'role', role, 'ipl_team', ipl_team, 'cricsheet_id', cricsheet_id)) from players"));

const matches: ProvisionalMatch[] = [];
for (const c of cards) {
  const r = toProvisional(c, league);
  if ("problem" in r) { console.log(`${c.name}: ${r.problem}`); continue; }
  matches.push(r.match);
  if (r.unknown.length) console.log(`${c.name}: not linked to a player of ours: ${r.unknown.join(", ")}`);
}
let stored: string;
if (site) { const r = await viaSite("PUT", matches); old(r); stored = await r.text(); if (!r.ok) throw new Error(`The site answered ${r.status}: ${stored.slice(0, 300)}`); }
else {
  const file = join(dir, "..", "provisional.json");
  writeFileSync(file, JSON.stringify(matches)); writeFileSync(`${file}.sql`, `\\set p \`cat ${file}\`\nselect _import_provisional(:'p'::jsonb);\n`);
  stored = psql("-1", "-f", `${file}.sql`).trim();
}
console.log(`${matches.length} scorecards, ${stored} stored as provisional. The others have their final points already.`);

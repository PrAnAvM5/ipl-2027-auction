// Match night: gets the scorecards of finished IPL matches from CricketData, each one once, into a folder that is kept
// between runs. The free key allows 100 requests a day; the list of matches costs 1 and a scorecard 10.
// Usage: CRICKETDATA_KEY=... node --experimental-strip-types scripts/fetch_cards.ts <folder> [season]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type LeaguePlayer } from "../src/lib/scoring/import.ts";
import { type Listed, toFetch } from "../src/lib/scoring/cards.ts";
import { type Scorecard, toProvisional } from "../src/lib/scoring/scorecard.ts";

const [dir, season = "2027"] = process.argv.slice(2), key = process.env.CRICKETDATA_KEY?.trim();
if (!key) { console.log("::notice::There is no CRICKETDATA_KEY, so there are no provisional scores."); process.exit(0); }
/** Stop here, so a person can still try something the same day. */
const DAILY = 85;
mkdirSync(dir, { recursive: true });
const file = join(dir, "state.json");
const state = (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { tries: {} }) as { series?: string; tries: Record<string, number>; problem?: string | null };
const problems = new Set<string>();
let used = 0;

async function ask<T>(path: string, params: Record<string, string>): Promise<T | null> {
  try {
    const res = await fetch(`https://api.cricapi.com/v1/${path}?${new URLSearchParams({ apikey: key!, ...params })}`, { signal: AbortSignal.timeout(30_000) });
    const body = (await res.json()) as { status: string; reason?: string; data?: T; info?: { hitsToday?: number } };
    used = body.info?.hitsToday ?? used;
    if (body.status !== "success") { const why = `${path}: ${String(body.reason ?? body.status).replaceAll(key!, "<key>")}`; problems.add(why); console.log(why); }
    return body.data ?? null;
  } catch (e) {
    problems.add(`${path}: no answer`);
    console.log(`${path}: no answer (${(e as Error).name})`); // the address holds the key, so it is never printed
    return null;
  }
}

if (!state.series) state.series = (await ask<{ id: string; name: string }[]>("series", { search: "Indian Premier League" }))?.find((s) => s.name === `Indian Premier League ${season}`)?.id;
const list = state.series ? ((await ask<{ matchList?: Listed[] }>("series_info", { id: state.series }))?.matchList ?? []) : [];
const wanted = toFetch(list, Date.now(), (id) => existsSync(join(dir, `${id}.json`)), state.tries);
console.log(`IPL ${season}: ${list.length} matches listed, ${wanted.length} finished without a scorecard here. ${used} of 100 requests used today.`);
for (const m of wanted) {
  if (used + 10 > DAILY) { console.log(`::notice::${used} requests used today. The rest waits.`); break; }
  state.tries[m.id] = (state.tries[m.id] ?? 0) + 1;
  const card = await ask<Scorecard>("match_scorecard", { id: m.id });
  const r = card ? toProvisional(card, [] as LeaguePlayer[]) : { problem: "no scorecard" };
  if ("problem" in r) {
    console.log(`${m.name}: ${r.problem}. Try ${state.tries[m.id]} of 3.`);
    if (state.tries[m.id] >= 3) problems.add(`${m.name}: ${r.problem}, after three tries. Waiting for Cricsheet.`);
  }
  else { writeFileSync(join(dir, `${m.id}.json`), JSON.stringify(card)); console.log(`${m.name}: complete.`); }
}
state.problem = [...problems].join(". ") || null; // shown to the admin
writeFileSync(file, JSON.stringify(state));

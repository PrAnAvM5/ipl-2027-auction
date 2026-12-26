// Downloads Cricsheet's IPL files and stores every player's Dream11 points.
// Usage: DB_URL=... node --experimental-strip-types scripts/import_scores.ts [season] [--dry-run]
// With SITE_URL instead of DB_URL it goes through that site's /api/scores, proving with a GitHub token which job it is.
// Safe to run as often as you like: each run replaces what it stored before.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CricsheetMatch } from "../src/lib/scoring/dream11.ts";
import { isWholeZip } from "../src/lib/scoring/zip.ts";
import { type ImportMatch, isIpl, type LeaguePlayer, toImport } from "../src/lib/scoring/import.ts";

const SOURCE = "https://cricsheet.org/downloads/ipl_json.zip";
const season = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "2027";
const dryRun = process.argv.includes("--dry-run");
const url = process.env.DB_URL;
const site = process.env.SITE_URL?.replace(/\/+$/, "");
if (!url && !site) throw new Error("Set DB_URL or SITE_URL");

/** One call to the site. Null when the released version has no score import yet. */
async function viaSite(body?: ImportMatch[]): Promise<unknown> {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: at, ACTIONS_ID_TOKEN_REQUEST_TOKEN: with_ } = process.env;
  if (!at || !with_) throw new Error("No GitHub token: the job needs id-token: write");
  const signed = await fetch(`${at}&audience=${encodeURIComponent(site!)}`, { headers: { Authorization: `Bearer ${with_}` } });
  const { value } = (await signed.json()) as { value: string };
  const res = await fetch(`${site}/api/scores`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  if (res.status === 404 && !body) return null;
  if (!res.ok) throw new Error(`The site answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

/** Cricsheet sometimes answers 200 with a web page instead of the file. Wait and ask again, twice at most. */
async function download(): Promise<Buffer> {
  for (let attempt = 1; ; attempt++) {
    let problem: string;
    try {
      const res = await fetch(SOURCE, {
        headers: { "User-Agent": "ipl-2027-auction score import (+https://github.com/PrAnAvM5/ipl-2027-auction)" },
        signal: AbortSignal.timeout(120_000),
      });
      const body = Buffer.from(await res.arrayBuffer());
      if (res.ok && isWholeZip(body)) return body;
      problem = `status ${res.status}, ${res.headers.get("content-type")}, ${body.length} bytes, starts ${JSON.stringify(body.subarray(0, 300).toString("latin1"))}`;
    } catch (e) {
      problem = String(e);
    }
    if (attempt === 3) throw new Error(`Cricsheet didn't send the match file. ${problem}`);
    console.log(`Attempt ${attempt} failed: ${problem}`);
    await new Promise((r) => setTimeout(r, attempt * 45_000));
  }
}

const psql = (...args: string[]) => execFileSync("psql", [url!, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
const dir = mkdtempSync(join(tmpdir(), "scores-"));
try {
  const fromSite = site ? ((await viaSite()) as LeaguePlayer[] | null) : null;
  if (site && !fromSite) {
    console.log("::notice::The released version has no score import yet. Nothing to do.");
    process.exit(0);
  }
  writeFileSync(join(dir, "ipl.zip"), await download());
  execFileSync("unzip", ["-q", join(dir, "ipl.zip"), "*.json", "-d", dir]);

  const league: LeaguePlayer[] = fromSite ?? JSON.parse(psql("-c", "select json_agg(json_build_object('id', id, 'name', name, 'role', role, 'ipl_team', ipl_team, 'cricsheet_id', cricsheet_id)) from players"));
  const matches: ImportMatch[] = [];
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".json"))) {
    const m = JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch;
    if (isIpl(m, season)) matches.push(toImport(f.replace(".json", ""), m, league));
  }
  matches.sort((a, b) => a.date.localeCompare(b.date) || (a.match_no ?? 999) - (b.match_no ?? 999));
  const last = matches.at(-1);
  console.log(`IPL ${season}: ${matches.length} matches at Cricsheet${last ? `, latest ${last.teams.join(" v ")} on ${last.date}` : ""}.`);
  const unknown = new Map(matches.flatMap((m) => m.unlinked.map((u) => [u.id, `${u.name} (${u.team})`])));
  if (unknown.size) console.log(`${dryRun ? "" : "::warning::"}${unknown.size} players not linked: ${[...unknown.values()].join(", ")}`);

  if (dryRun) console.log("Dry run: nothing stored.");
  else if (matches.length && site) console.log(`Stored ${await viaSite(matches)} matches.`);
  else if (matches.length) {
    const file = join(dir, "import.json");
    writeFileSync(file, JSON.stringify(matches));
    writeFileSync(join(dir, "import.sql"), `\\set p \`cat ${file}\`\nselect _import_matches(:'p'::jsonb);\n`);
    console.log(`Stored ${psql("-1", "-f", join(dir, "import.sql")).trim()} matches.`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

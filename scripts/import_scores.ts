// Downloads Cricsheet's IPL files and stores every player's Dream11 points.
// Usage: DB_URL=... node --experimental-strip-types scripts/import_scores.ts [season] [--dry-run]
// Safe to run as often as you like: each run replaces what it stored before.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CricsheetMatch } from "../src/lib/scoring/dream11.ts";
import { type ImportMatch, isIpl, type LeaguePlayer, toImport } from "../src/lib/scoring/import.ts";

const SOURCE = "https://cricsheet.org/downloads/ipl_json.zip";
const season = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "2027";
const dryRun = process.argv.includes("--dry-run");
const url = process.env.DB_URL;
if (!url) throw new Error("DB_URL is not set");

const psql = (...args: string[]) => execFileSync("psql", [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", maxBuffer: 1 << 26 });
const dir = mkdtempSync(join(tmpdir(), "scores-"));
try {
  const res = await fetch(SOURCE, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Cricsheet answered ${res.status}`);
  writeFileSync(join(dir, "ipl.zip"), Buffer.from(await res.arrayBuffer()));
  execFileSync("unzip", ["-q", join(dir, "ipl.zip"), "*.json", "-d", dir]);

  const league: LeaguePlayer[] = JSON.parse(psql("-c", "select json_agg(json_build_object('id', id, 'name', name, 'role', role, 'ipl_team', ipl_team, 'cricsheet_id', cricsheet_id)) from players"));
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
  else if (matches.length) {
    const file = join(dir, "import.json");
    writeFileSync(file, JSON.stringify(matches));
    writeFileSync(join(dir, "import.sql"), `\\set p \`cat ${file}\`\nselect _import_matches(:'p'::jsonb);\n`);
    console.log(`Stored ${psql("-1", "-f", join(dir, "import.sql")).trim()} matches.`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

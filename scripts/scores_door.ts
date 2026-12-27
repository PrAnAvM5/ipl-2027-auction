// The two ways a job reaches the scores: straight into staging's database, or through the live site, which GitHub's signed token opens.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const url = process.env.DB_URL, site = process.env.SITE_URL?.replace(/\/+$/, "");
export const viaWebsite = !!site;
export function needDoor() { if (!url && !site) throw new Error("Set DB_URL or SITE_URL"); }

export async function ask(method: "GET" | "POST" | "PUT" | "PATCH", body?: unknown): Promise<Response> {
  const { ACTIONS_ID_TOKEN_REQUEST_URL: at, ACTIONS_ID_TOKEN_REQUEST_TOKEN: with_ } = process.env;
  if (!at || !with_) throw new Error("No GitHub token: the job needs id-token: write");
  const signed = await fetch(`${at}&audience=${encodeURIComponent(site!)}`, { headers: { Authorization: `Bearer ${with_}` } });
  const { value } = (await signed.json()) as { value: string };
  return fetch(`${site}/api/scores`, { method, headers: { Authorization: `Bearer ${value}`, "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(60_000) });
}
/** The released version is older than this job. */
export const tooOld = (r: Response) => r.status === 404 || r.status === 405;
export const psql = (...args: string[]) => execFileSync("psql", [url!, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...args], { encoding: "utf8", maxBuffer: 1 << 26 });

/** Calls one database function with one JSON argument, on staging. */
export function call(fn: string, json: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "door-"));
  try {
    writeFileSync(join(dir, "p.json"), JSON.stringify(json));
    writeFileSync(join(dir, "p.sql"), `\\set p \`cat ${join(dir, "p.json")}\`\nselect ${fn}(:'p'::jsonb);\n`);
    return psql("-1", "-f", join(dir, "p.sql")).trim();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Tells the app how the run went. Never makes the job itself fail. */
export async function report(source: "cricsheet" | "scorecard", ok: boolean, note: string) {
  try {
    if (site) { const r = await ask("PATCH", { source, ok, note }); if (!r.ok && !tooOld(r)) console.log(`Couldn't report the run: ${r.status}`); }
    else psql("-c", `select _score_run('${source}', ${ok}, $note$${note.replaceAll("$note$", "")}$note$)`);
  } catch (e) { console.log(`Couldn't report the run: ${(e as Error).message.slice(0, 200)}`); }
}

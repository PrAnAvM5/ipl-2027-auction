// What every page loads on staging, as an ordinary player: requests, bytes, time. Then where the database spent its time.
import { chromium, devices } from "@playwright/test";
import { execFileSync } from "node:child_process";
const site = process.env.APP_URL!, team = process.env.PAGES_TEAM ?? "KKR";
if (!site) throw new Error("APP_URL is needed");
const psql = (q: string) => execFileSync("psql", [process.env.DB_URL!, "-X", "-q", "-At", "-c", q], { encoding: "utf8" }).trim();
const GAME = process.env.PAGES_GAME ?? psql("select id from games where name = 'Game by bots'"); if (!GAME) throw new Error("There is no Game by bots.");
const b = await chromium.launch(), ctx = await b.newContext({ ...devices["Pixel 7"], timezoneId: "Asia/Kolkata" });
const p = await ctx.newPage(), cdp = await ctx.newCDPSession(p); await cdp.send("Network.enable");
interface R { url: string; kind: string; size: number; ms: number; start: number; cached: boolean }
let reqs = new Map<string, R>();
cdp.on("Network.requestWillBeSent", (e) => reqs.set(e.requestId, { url: e.request.url, kind: e.type ?? "", size: 0, ms: 0, start: e.timestamp, cached: false }));
cdp.on("Network.requestServedFromCache", (e) => { const r = reqs.get(e.requestId); if (r) r.cached = true; });
cdp.on("Network.loadingFinished", (e) => { const r = reqs.get(e.requestId); if (r) { r.size = e.encodedDataLength; r.ms = Math.round((e.timestamp - r.start) * 1000); } });
const name = (u: string) => { const x = new URL(u); return x.pathname.includes("/rpc/") ? `db:${x.pathname.split("/rpc/")[1]}` : x.pathname.includes("/rest/v1/") ? `db:table ${x.pathname.split("/v1/")[1]}` : x.pathname.includes("/_next/") ? `file:${x.pathname.split(".").at(-1)}` : x.pathname; };
async function step(label: string, act: () => Promise<unknown>, wait = 3500) {
  reqs = new Map(); const t = performance.now(); await act(); const seen = Math.round(performance.now() - t); await p.waitForTimeout(wait);
  const l = [...reqs.values()].filter((r) => !r.cached && r.url.startsWith("http")), db = l.filter((r) => name(r.url).startsWith("db:"));
  const files = l.filter((r) => name(r.url).startsWith("file:"));
  const by = new Map<string, { n: number; kb: number; ms: number }>(); for (const r of db) { const k = name(r.url).slice(3), x = by.get(k) ?? { n: 0, kb: 0, ms: 0 }; by.set(k, { n: x.n + 1, kb: x.kb + r.size / 1024, ms: Math.max(x.ms, r.ms) }); }
  console.log(`PG ${label.padEnd(22)} shown ${String(seen).padStart(5)} ms | files ${files.length}, ${(files.reduce((n, r) => n + r.size, 0) / 1024).toFixed(0)} KB | database ${db.length}, ${(db.reduce((n, r) => n + r.size, 0) / 1024).toFixed(1)} KB | ${[...by].map(([k, x]) => `${k}${x.n > 1 ? ` x${x.n}` : ""} ${x.kb.toFixed(1)}KB ${x.ms}ms`).join(", ")}`);
  const dom = await p.evaluate(() => [document.querySelectorAll("*").length, document.documentElement.scrollHeight]); console.log(`PG ${"".padEnd(22)} ${dom[0]} elements, ${(dom[1] / 839).toFixed(1)} screens high`);
}
const stats = () => psql("select coalesce(sum(calls),0) || '|' || coalesce(round(sum(total_exec_time)),0) from pg_stat_statements");
await step("login page", () => p.goto(`${site}/login`));
await step("sign in, home", async () => { await p.getByRole("button", { name: team, exact: true }).click(); await p.getByRole("region", { name: "Your games" }).waitFor(); });
await step("game, first time", async () => { await p.goto(`${site}/g/${GAME}`, { waitUntil: "commit" }); await p.getByRole("heading", { name: "Leaderboard" }).waitFor(); });
for (const [h, ready] of [["matches", "Finished"], ["auction", "Biggest buys"], ["squad", ""], ["players", ""], ["trades", ""], ["trades/new", "New trade"], ["rulebook", ""], ["more", ""], ["leaderboard", "Leaderboard"]] as const)
  await step(`#${h}`, async () => { await p.evaluate((x) => { location.hash = x; }, h); if (ready) await p.getByRole("heading", { name: ready }).first().waitFor({ timeout: 15000 }); });
await step("one minute, doing nothing", async () => {}, 60_000);
await step("game, second time", async () => { await p.goto(`${site}/`); await p.goto(`${site}/g/${GAME}`, { waitUntil: "commit" }); await p.getByRole("heading", { name: "Leaderboard" }).waitFor(); });
await b.close();
console.log("PG total statements|ms", stats());
console.log(psql(`select 'PG sql ' || calls || ' calls, ' || round(mean_exec_time::numeric,1) || ' ms each, ' || round(max_exec_time::numeric) || ' worst, ' || round(total_exec_time::numeric/1000,1) || ' s: ' || left(regexp_replace(query, '\\s+', ' ', 'g'), 110) from pg_stat_statements where query !~* 'pg_|backup' order by total_exec_time desc limit 25`));
console.log(psql(`select 'PG table ' || relname || ': ' || n_live_tup || ' rows, ' || pg_size_pretty(pg_total_relation_size(relid)) || ', ' || n_dead_tup || ' dead, whole-table reads ' || seq_scan || ' (' || seq_tup_read || ' rows), by index ' || coalesce(idx_scan,0) from pg_stat_user_tables where schemaname in ('public','realtime') order by pg_total_relation_size(relid) desc limit 18`));
console.log(psql(`select 'PG unused index ' || indexrelname || ' ' || pg_size_pretty(pg_relation_size(indexrelid)) from pg_stat_user_indexes where schemaname='public' and idx_scan = 0 and indexrelname !~ 'pkey|_key'`));
console.log("PG database size", psql("select pg_size_pretty(pg_database_size(current_database()))"));

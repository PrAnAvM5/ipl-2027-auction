// Sends a whole season through the same door as the live site, on staging's real database and with its real time limit,
// and times the pages people open. Everything happens in one transaction that is taken back.
import { readFileSync } from "node:fs";
import pg from "pg";

const db = process.env.DB_URL!;
if (!db || db.includes("wixkzukpcdazuaocyfyn")) throw new Error("Staging only.");
const { matches, league } = JSON.parse(readFileSync(process.argv[2], "utf8")) as { matches: { players: { player_id: number }[] }[]; league: [number, string][] };
const key = "rehearsal-".padEnd(48, "x");
const c = new pg.Client({ connectionString: db, ssl: { rejectUnauthorized: false } });
await c.connect();
const here = new Map((await c.query("select id, name from players")).rows.map((p) => [p.name, p.id])), ids = new Map(league.map(([id, name]) => [id, here.get(name)]));
matches.forEach((m) => m.players.forEach((p) => (p.player_id = ids.get(p.player_id)!)));
const body = JSON.stringify(matches);
const time = async (sql: string, p: unknown[] = []) => { const t = performance.now(); await c.query(sql, p); return Math.round(performance.now() - t); };
console.log(`A whole season is ${Math.round(body.length / 1024)} KB. The website accepts at most 4500 KB in one go.`);
const { rows } = await c.query("select rolname, rolconfig from pg_roles where rolname in ('anon', 'authenticated', 'authenticator')");
console.log("Time limits: " + rows.map((r) => `${r.rolname} ${(r.rolconfig ?? []).filter((x: string) => x.includes("timeout")).join(" ") || "none of its own"}`).join("; "));
const limit = rows.find((r) => r.rolname === "anon")?.rolconfig?.find((x: string) => x.startsWith("statement_timeout="))?.split("=")[1] ?? "3s";
try {
  await c.query("begin");
  await c.query("select _add_score_key($1)", [key]);
  const trip = await time("select 1");
  await c.query("savepoint s");
  for (const [what, n] of [["first time", matches.length], ["every time after", matches.length]] as const) {
    await c.query("set local role anon");
    await c.query("set local statement_timeout = 0");
    const ms = await time("select scores_import($1, $2)", [key, body]);
    await c.query("reset role");
    console.log(`Storing ${n} matches, ${what}: ${ms - trip} ms. The limit for this door is ${limit}.`);
  }
  const { rows: [{ last }] } = await c.query("select max(id) as last from matches");
  const { rows: [who] } = await c.query("select user_id, game_id from participants where user_id is not null order by game_id limit 1");
  await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [who.user_id, JSON.stringify({ "x-game": String(who.game_id) })]);
  await c.query("set local role authenticated");
  for (const f of ["leaderboard()", "match_list()", `match_detail(${last})`, "home()"]) {
    const a = []; for (let i = 0; i < 5; i++) a.push((await time(`select ${f}`)) - trip);
    console.log(`${f.split("(")[0]} with a full season: ${a.sort((x, y) => x - y)[2]} ms`);
  }
} finally {
  await c.query("rollback");
  await c.end();
}

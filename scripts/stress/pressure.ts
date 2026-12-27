// Many people open the real staging site in the same second, and then sit in a game: how fast, how much, and what it costs
// the database. Run before and after a change that should make things faster.
import { createServerClient } from "@supabase/ssr";
import { type Bot, check, finish, key, psql, say, show, signIn, sleep, stat, url } from "./bots.ts";

const site = process.env.APP_URL!, games = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { stress: number }, G = games.stress;
/** What a phone asks by itself after the page has arrived. Keep in step with Room.tsx. */
const CALLS: [string, object][] = JSON.parse(process.env.CALLS || "null") ?? [["trades_view", {}], ["replacements_view", {}], ["team_chats", {}], ["chat_feed", { p_room: "main" }], ["chat_feed", { p_room: "auction" }], ["room_state", {}]];
async function cookie(b: Bot) {
  const jar = new Map<string, string>();
  const c = createServerClient(url!, key!, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach((x) => jar.set(x.name, x.value)) } });
  const { error } = await c.auth.setSession({ access_token: b.token, refresh_token: "not-needed-for-an-hour" }); if (error) throw error;
  return [...jar].map(([n, v]) => `${n}=${encodeURIComponent(v)}`).join("; ");
}
const reset = () => psql("-c", "select extensions.pg_stat_statements_reset()");
const cost = () => { const [c, t] = psql("-c", "select coalesce(sum(calls),0), coalesce(round(sum(total_exec_time)),0) from extensions.pg_stat_statements where query like 'WITH pgrst%'").split("|").map(Number); return { calls: c, ms: t }; };
try {
  const bots = await signIn([G]), jars = await Promise.all(bots.map(cookie));
  await bots[0].must(G, "admin_open_room", { p_room: "marquee" }); await bots[0].must(G, "host_start_lot");
  const open = async (i: number) => {
    const t = performance.now();
    try {
      const r = await fetch(`${site}/g/${G}`, { headers: { cookie: jars[i % 10], "accept-encoding": "gzip" }, redirect: "manual", signal: AbortSignal.timeout(30_000) }), text = await r.text(), page = performance.now() - t;
      const c = await Promise.all(CALLS.map(([f, a]) => bots[i % 10].rpc(G, f, a)));
      return { ok: r.status === 200 && text.includes("Marquee set"), page, all: performance.now() - t, errors: c.filter((x) => x.error).length, size: text.length };
    } catch { return { ok: false, page: 30_000, all: 30_000, errors: 1, size: 0 }; }
  };
  for (let i = 0; i < 4; i++) await open(i);
  say(`# Everybody opens the real page in the same second (${CALLS.length} questions of the phone itself afterwards)`); say();
  say("| People | Page arrived: typical, slowest 5%, worst | Everything there: typical, slowest 5%, worst | Failed | Database time each |"); say("|---|---|---|---|---|");
  for (const n of [1, 10, 25, 50, 100, 150]) {
    reset(); const r = await Promise.all(Array.from({ length: n }, (_, i) => open(i))), c = cost(), bad = r.filter((x) => !x.ok || x.errors).length;
    say(`| ${n} | ${show(r.map((x) => x.page)).replaceAll(" | ", ", ")} | ${show(r.map((x) => x.all)).replaceAll(" | ", ", ")} | ${bad} | ${(c.ms / n).toFixed(0)} ms in ${(c.calls / n).toFixed(1)} questions |`);
    if (n <= 50) check(bad === 0, `nobody of ${n} failed`); await sleep(4000);
  }
  say(`The page itself: ${Math.round(stat([(await open(0)).size]).mid / 1024)} KB before compression.`);
} finally { psql("-c", "delete from auth.users where email like '%@bots.ipl2027.test'"); psql("-f", "scripts/stress/cleanup.sql"); }
finish();

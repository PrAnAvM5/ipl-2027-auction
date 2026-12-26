// Ten bots on the real staging services: signs in, bids at the same moment, counts how fast every phone hears it, opens the
// app with more and more people, and plays one whole game. Run by hand: Actions > Stress test. Never on the live site.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, DB_URL: db, GITHUB_STEP_SUMMARY: summary } = process.env;
if (!url || !key || !db) throw new Error("SUPABASE_URL, SUPABASE_ANON_KEY and DB_URL are needed");
if (db.includes("wixkzukpcdazuaocyfyn")) throw new Error("Never on the live site.");

const password = randomBytes(24).toString("hex");
const psql = (...a: string[]) => execFileSync("psql", [db, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...a], { encoding: "utf8", env: { ...process.env, BOT_PASSWORD: password } }).trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const rand = (n: number) => Math.floor(Math.random() * n);
const say = (line = "") => { console.log(line); if (summary) appendFileSync(summary, line + "\n"); };
const stat = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0);
  return { n: a.length, mid: at(0.5), p95: at(0.95), max: at(1) };
};
const show = (a: number[]) => { const x = stat(a); return `${x.mid} ms | ${x.p95} ms | ${x.max} ms`; };
let bad = 0;
const check = (ok: boolean, what: string) => { say(`- ${ok ? "OK" : "**FAILED**"}: ${what}`); if (!ok) bad++; };

interface Lot { id: number; status: string; current_lakh: number | null; base_lakh: number; leader_id: string | null; rtm_holder_id: string | null; version: number; player_id: number }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each call answers something else
type Answer = { data: any; error: { message: string } | null; ms: number };
class Bot {
  constructor(readonly code: string, readonly token: string) {}
  id: Record<number, string> = {};
  async rpc(game: number, fn: string, args: object = {}): Promise<Answer> {
    const t = performance.now();
    try {
      const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", signal: AbortSignal.timeout(20_000), body: JSON.stringify(args),
        headers: { apikey: key!, Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", "x-game": String(game) } });
      const text = await r.text(), body = text ? JSON.parse(text) : null;
      return { data: r.ok ? body : null, error: r.ok ? null : { message: body?.message ?? `HTTP ${r.status}` }, ms: performance.now() - t };
    } catch (e) { return { data: null, error: { message: `network: ${(e as Error).name}` }, ms: performance.now() - t }; }
  }
  async must(game: number, fn: string, args: object = {}) {
    const r = await this.rpc(game, fn, args);
    if (r.error) throw new Error(`${this.code} ${fn}: ${r.error.message}`);
    return r.data;
  }
}
/** One phone: a live connection of its own that notes when each version of a lot arrives. */
class Phone {
  seen = new Map<string, number>();
  constructor(readonly client: SupabaseClient) {}
  static async open(bot: Bot, game: number, hear?: (l: Lot) => void): Promise<Phone> {
    const client = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
    await client.realtime.setAuth(bot.token);
    const phone = new Phone(client);
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error("no live connection in 15 s")), 15_000);
      client.channel(`auction:${game}`, { config: { private: true } })
        .on("broadcast", { event: "lot" }, ({ payload }: { payload: Lot }) => { const k = `${payload.id}:${payload.version}`; if (!phone.seen.has(k)) phone.seen.set(k, performance.now()); hear?.(payload); })
        .subscribe((s: string, e?: Error) => { if (s === "SUBSCRIBED") { clearTimeout(t); ok(); } else if (s === "CHANNEL_ERROR") { clearTimeout(t); no(e ?? new Error(s)); } });
    });
    return phone;
  }
  close = () => this.client.realtime.disconnect();
}
const dbTime = (fn: string) => { try { const [c, t, m] = psql("-c", `select coalesce(sum(calls),0), coalesce(sum(total_exec_time),0), coalesce(max(max_exec_time),0) from extensions.pg_stat_statements where query ilike '%"${fn}"%'`).split("|").map(Number); return { c, t, m }; } catch { return null; } };

const games = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { stress: number; bots: number };
let phones: Phone[] = [];
try {
  const codes = psql("-c", "select code from franchises order by 1").split("\n");
  const bots: Bot[] = [];
  for (const code of codes) {
    const { data, error } = await createClient(url, key, { auth: { persistSession: false } }).auth.signInWithPassword({ email: `${code.toLowerCase()}@bots.ipl2027.test`, password });
    if (error) throw error;
    bots.push(new Bot(code, data.session.access_token));
  }
  for (const g of [games.stress, games.bots]) for (const row of psql("-c", `select franchise_code, id from participants where game_id = ${g}`).split("\n")) { const [c, id] = row.split("|"); bots.find((b) => b.code === c)!.id[g] = id; }
  const host = bots.find((b) => b.code === "CSK")!;
  const G = games.stress;

  say("# Stress test"); say();
  const plain: number[] = [];
  for (let i = 0; i < 15; i++) plain.push((await host.rpc(G, "rulebook")).ms);
  const base = stat(plain).mid;
  say(`GitHub's machine is in the US and the database in Mumbai: the plainest possible call takes ${base} ms from here. Times below include that trip.`); say();

  // 1. Everyone bids in the same instant.
  await host.must(G, "admin_open_room", { p_room: "marquee" });
  phones = await Promise.all(bots.map((b) => Phone.open(b, G)));
  await sleep(1000);
  const bidMs: number[] = [], hearMs: number[] = [];
  let winners = 0, rounds = 0, missed = 0;
  const why = new Map<string, number>();
  const before = dbTime("place_bid");
  for (let i = 0; i < 25; i++) {
    let lot: Lot = await host.must(G, "host_start_lot");
    await sleep(500);
    const at = performance.now(), amount = lot.base_lakh;
    const r = await Promise.all(bots.map((b) => b.rpc(G, "place_bid", { p_lot_id: lot.id, p_amount_lakh: amount })));
    r.forEach((x) => { bidMs.push(x.ms); if (x.error) why.set(x.error.message, (why.get(x.error.message) ?? 0) + 1); });
    const won = r.filter((x) => !x.error); winners += won.length; rounds++;
    await sleep(900);
    if (won[0]) for (const p of phones) { const t = p.seen.get(`${lot.id}:${won[0].data.version}`); if (t) hearMs.push(t - at); else missed++; }
    lot = await host.must(G, "host_hammer");
    if (lot.status === "rtm_offer") await bots.find((b) => b.id[G] === lot.rtm_holder_id)!.must(G, "rtm_respond", { p_use: false });
    await sleep(300);
  }
  const after = dbTime("place_bid");
  say("## All 10 teams bid in the same instant, 25 times"); say(); say("| | typical | slowest 5% | worst |"); say("|---|---|---|---|");
  say(`| Answer to the bidder | ${show(bidMs)} |`); say(`| New price on every phone | ${show(hearMs)} |`); say();
  if (before && after && after.c > before.c) say(`Inside the database one bid takes ${((after.t - before.t) / (after.c - before.c)).toFixed(1)} ms on average, waiting for the others included.`);
  say(`Refused bids: ${[...why].map(([k, n]) => `${n} ${k}`).join(", ")}`);
  check(winners === rounds, `exactly one winner every time (${winners} in ${rounds} rounds)`);
  check(missed === 0, `every phone heard every price (${missed} missed)`); say();

  // 2. A bidding war: everyone reacts to every price like people do.
  const war = { bids: 0, no: 0, other: 0, ms: [] as number[] };
  let current: Lot = await host.must(G, "host_start_lot");
  let on = true;
  phones.forEach((p) => p.close());
  phones = await Promise.all(bots.map((b) => Phone.open(b, G, (l) => { if (l.version > current.version || l.id !== current.id) current = l; })));
  const step = (l: Lot) => (l.current_lakh === null ? l.base_lakh : l.current_lakh + (l.current_lakh < 100 ? 10 : l.current_lakh < 400 ? 25 : 50));
  const t0 = performance.now();
  const people = bots.map(async (b) => {
    while (on) {
      await sleep(250 + rand(1000));
      const l = current;
      if (!on || l.status !== "live" || l.leader_id === b.id[G]) continue;
      const r = await b.rpc(G, "place_bid", { p_lot_id: l.id, p_amount_lakh: step(l) });
      war.ms.push(r.ms);
      if (!r.error) war.bids++; else if (/bid_too_low|already_leading|lot_not_open|not_enough|purse|squad|overseas/.test(r.error.message)) war.no++; else { war.other++; console.log(r.error.message); }
    }
  });
  for (let i = 0; i < 5; i++) {
    await sleep(11_000);
    let l: Lot = await host.must(G, "host_hammer");
    if (l.status === "rtm_offer") l = await bots.find((b) => b.id[G] === l.rtm_holder_id)!.must(G, "rtm_respond", { p_use: false });
    if (i < 4) current = await host.must(G, "host_start_lot");
  }
  on = false; await Promise.all(people);
  const secs = (performance.now() - t0) / 1000;
  say("## One minute of bidding war, 10 teams reacting as fast as people"); say();
  say(`${war.bids} bids counted (${(war.bids / secs).toFixed(1)} a second), ${war.no} came too late and were refused. Answer: ${show(war.ms)} (typical, slowest 5%, worst).`);
  check(war.other === 0, `no errors (${war.other})`); say();

  // 3. More and more live connections.
  await host.must(G, "admin_open_room", { p_room: "main" }); // the marquee players are nearly used up
  say("## People watching live at the same time"); say(); say("| People | Joined | Price reached them, typical | slowest 5% | Missed |"); say("|---|---|---|---|---|");
  for (const n of [25, 50, 100, 150, 190]) {
    while (phones.length < n) {
      const batch = Array.from({ length: Math.min(20, n - phones.length) }, (_, i) => Phone.open(bots[(phones.length + i) % 10], G));
      const got = await Promise.allSettled(batch);
      phones.push(...got.flatMap((x) => (x.status === "fulfilled" ? [x.value] : [])));
      const lost = got.find((x) => x.status === "rejected");
      if (lost) { console.log("join refused:", (lost as PromiseRejectedResult).reason?.message); break; }
      await sleep(600);
    }
    const hear: number[] = []; let gone = 0;
    const lot: Lot = await host.must(G, "host_start_lot");
    await sleep(2500);
    let l = lot;
    for (let i = 0; i < 3; i++) {
      const at = performance.now();
      l = await bots[1 + (i % 2)].must(G, "place_bid", { p_lot_id: lot.id, p_amount_lakh: step(l) });
      await sleep(2500);
      for (const p of phones) { const t = p.seen.get(`${l.id}:${l.version}`); if (t) hear.push(t - at); else gone++; }
    }
    const done: Lot = await host.must(G, "host_hammer");
    if (done.status === "rtm_offer") await bots.find((b) => b.id[G] === done.rtm_holder_id)!.must(G, "rtm_respond", { p_use: false });
    const s = stat(hear);
    say(`| ${n} | ${phones.length} | ${s.mid} ms | ${s.p95} ms | ${((gone / Math.max(1, gone + hear.length)) * 100).toFixed(1)}% |`);
    if (n === 25) check(gone === 0, "nobody missed a price with 25 people");
    await sleep(2500);
    if (phones.length < n) break;
  }
  phones.forEach((p) => p.close()); phones = [];
  say();

  // 4. Everybody opens the app in the same second.
  say("## Everybody opens the auction page in the same second"); say(); say("Each opening is 8 questions to the database."); say(); say("| People | Page ready, typical | slowest 5% | worst | Errors |"); say("|---|---|---|---|---|");
  const page: [string, object][] = [["room_state", {}], ["chat_feed", { p_room: "main" }], ["chat_feed", { p_room: "auction" }], ["trades_view", {}], ["replacements_view", {}], ["team_chats", {}], ["sets_view", {}], ["player_list", {}]];
  for (const n of [1, 10, 25, 50, 100]) {
    const all = await Promise.all(Array.from({ length: n }, async (_, i) => { const r = await Promise.all(page.map(([f, a]) => bots[i % 10].rpc(G, f, a))); return { ms: Math.max(...r.map((x) => x.ms)), errors: r.filter((x) => x.error) }; }));
    const errors = all.flatMap((x) => x.errors);
    say(`| ${n} | ${show(all.map((x) => x.ms))} | ${errors.length} |`);
    if (errors.length) console.log([...new Set(errors.map((e) => e.error!.message))].join("; "));
    if (n === 10) check(errors.length === 0, "no errors with 10 people");
    await sleep(3000);
  }
  say();
  if (process.env.SITE_URL) {
    const open = async () => { const t = performance.now(); const r = await fetch(`${process.env.SITE_URL}/login`); await r.text(); return { ms: performance.now() - t, ok: r.ok }; };
    await open();
    const r = await Promise.all(Array.from({ length: 10 }, open));
    say(`The live site's sign-in page for 10 people at once: ${show(r.map((x) => x.ms))}.`); check(r.every((x) => x.ok), "all 10 pages arrived"); say();
  }

  // 5. One whole game.
  const B = games.bots;
  say("## One whole game, played by the bots"); say();
  let kept = 0;
  for (const b of bots) {
    const ids = psql("-c", `(select id from players where ipl_team = '${b.code}' and is_capped order by random() limit ${1 + rand(4)}) union all (select id from players where ipl_team = '${b.code}' and not is_capped order by random() limit ${rand(3)})`).split("\n").filter(Boolean).map(Number);
    await host.must(B, "admin_record_retentions", { p_participant: b.id[B], p_players: ids }); kept += ids.length;
  }
  const plan = ((await host.must(B, "sets_view")).sets as { players: { id: number }[] }[]).flatMap((s) => s.players.map((p) => p.id));
  check(plan.length + kept === 249 && psql("-c", `select count(*) from ownerships where game_id = ${B} and player_id in (${plan.join()})`) === "0", `${kept} retained, ${plan.length} in the sets, nobody in both`);
  const order: number[] = []; let sold = 0, unsold = 0, rtm = 0, odd = 0; const t1 = performance.now();
  for (const room of ["marquee", "main"]) {
    await host.must(B, "admin_open_room", { p_room: room });
    for (let left = Number(psql("-c", `select count(*) from lots l join auction_sets s on s.id = l.set_id where s.game_id = ${B} and s.room = '${room}' and l.status = 'queued'`)); left > 0; left--) {
      let lot: Lot = await host.must(B, "host_start_lot"); order.push(lot.player_id);
      for (let wave = rand(4); wave > 0; wave--) {
        const from = lot;
        const r = await Promise.all(Array.from({ length: 1 + rand(5) }, () => bots[rand(10)]).map((b) => b.rpc(B, "place_bid", { p_lot_id: from.id, p_amount_lakh: step(from) + 50 * rand(4) })));
        for (const x of r) { if (!x.error) { if (x.data.version > lot.version) lot = x.data; } else if (!/bid_too_low|already_leading|not_enough|purse|squad|overseas|max/.test(x.error.message)) { odd++; console.log(x.error.message); } }
      }
      lot = await host.must(B, "host_hammer");
      if (lot.status === "rtm_offer") {
        const holder = bots.find((b) => b.id[B] === lot.rtm_holder_id)!, buyer = bots.find((b) => b.id[B] === lot.leader_id)!;
        if (rand(2)) lot = await holder.must(B, "rtm_respond", { p_use: false });
        else { rtm++; await holder.must(B, "rtm_respond", { p_use: true }); await buyer.must(B, "rtm_raise"); lot = await holder.must(B, "rtm_decide", { p_match: true }); }
      }
      if (lot.status === "sold") sold++; else if (lot.status === "unsold") unsold++; else odd++;
    }
  }
  check(JSON.stringify(order) === JSON.stringify(plan), `all ${order.length} players came up once, in the order everyone could see`);
  check(odd === 0, `no surprises (${odd})`);
  say(`- ${sold} sold, ${unsold} unsold, ${rtm} taken back with RTM, in ${Math.round((performance.now() - t1) / 1000)} seconds`);
  check((await host.must(B, "trades_view")).open === false, "trades are closed before the auction is finished");
  await host.must(B, "admin_finish_auction");
  check((await host.must(B, "trades_view")).open === true, "trades open once it is");
  let deals = 0, tooSmall = 0;
  for (let i = 0; i < 12; i++) {
    const [a, b] = [bots[rand(10)], bots[rand(10)]]; if (a === b) continue;
    const one = (x: Bot) => psql("-c", `select player_id from ownerships where participant_id = '${x.id[B]}' and valid_to is null order by random() limit 1`).split("\n").filter(Boolean).map(Number);
    const o = await a.rpc(B, "trade_offer", { p_to: b.id[B], p_give: one(a), p_get: one(b) });
    if (o.error) { if (o.error.message === "squad_short") tooSmall++; else if (!/overseas|players_both/.test(o.error.message)) { odd++; console.log(o.error.message); } continue; }
    if (!(await b.rpc(B, "trade_answer", { p_id: o.data, p_accept: true })).error) deals++;
  }
  say(`- ${deals} trades agreed, ${tooSmall} refused because a team would have fewer than 18`);
  check(psql("-c", `select count(*) from ownerships where game_id = ${B} and acquired_via = 'trade' and extract(isodow from valid_from at time zone 'Asia/Kolkata') <> 1`) === "0", "every traded player counts from a Monday");
  const h = JSON.parse(psql("-c", "select health_check()"));
  check(h.purse_mismatches === 0 && h.squads_over_max === 0 && h.overseas_over_max === 0 && h.owned_in_sets === 0, "every purse adds up, no squad is too big, nobody with a team is in a set");
  say();
} finally {
  phones.forEach((p) => p.close());
  // The bots' game stays to look at. Their logins and the stress game go.
  psql("-c", "delete from auth.users where email like '%@bots.ipl2027.test'");
  psql("-c", "update games set name = 'Finished bot game' where name = 'Bot game'");
  psql("-f", "scripts/stress/cleanup.sql");
}
say(bad ? `**${bad} checks failed.**` : "**All checks passed.**");
process.exit(bad ? 1 : 0);

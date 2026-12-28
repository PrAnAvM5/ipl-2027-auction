// Plays the bot games that the owner starts on the bots page of staging. Every bot has its own login and uses the same
// door as a phone. After every player everything is added up once more; whatever doesn't fit goes into the run's log.
// Usage: RUN=<number> node --experimental-transform-types scripts/bots/play.ts
import { readFileSync } from "node:fs";
import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { Bot, key, type Lot, password, Phone, psql, sleep, stat, step, url } from "../stress/bots.ts";
import { type Char, charOf, dice, FINE, type Goal, reached, type Setup } from "./characters.ts";

const RUN = Number(process.env.RUN), SITE = process.env.APP_URL;
if (!Number.isInteger(RUN) || RUN < 1) throw new Error("RUN is needed");
const local = /localhost|127\.0\.0\.1/.test(process.env.DB_URL!);
const db = new pg.Pool({ connectionString: process.env.DB_URL, max: 4, ssl: local ? false : { rejectUnauthorized: false } });
const q = async <T extends object>(sql: string, p: unknown[] = []) => (await db.query(sql, p)).rows as T[];
const log = async (game: number | null, level: "info" | "ok" | "bug", body: string) => { console.log(`${level.toUpperCase()} ${game ?? ""} ${body}`); await q("insert into bot_log (run_id, game_id, level, body) values ($1, $2, $3, $4)", [RUN, game, level, body.slice(0, 1000)]); };

const [row] = await q<{ setup: Setup; until: Goal; staging: boolean; facts: Record<string, unknown> }>("select setup, until, facts, _staging() staging from bot_runs where id = $1", [RUN]);
if (!row) throw new Error(`There is no run ${RUN}.`);
if (!row.staging) throw new Error("Bots play on staging only.");
const { setup, until } = row, facts = row.facts;
const say = { cr: (n: number) => `₹${n / 100} Cr` };
let stop = false, go = false;
async function beat(status = "running") {
  const [r] = await q<{ stop: boolean; go: boolean }>("update bot_runs set beat_at = now(), status = $2, facts = $3 where id = $1 returning stop, go", [RUN, status, JSON.stringify(facts)]);
  if (!r) throw new Error("The run was deleted.");
  stop ||= r.stop; go ||= r.go;
}
const times: number[] = [];

async function play(G: number, nr: number, bots: Bot[]) {
  const rng = dice(`${setup.seed}:${nr}`), rand = (n: number) => Math.floor(rng() * n), pick = <T>(a: T[]): T => a[rand(a.length)], lucky = (percent: number) => rng() * 100 < percent;
  const teams = await q<{ id: string; code: string; user_id: string | null; bot: boolean }>("select id, franchise_code code, user_id, _is_bot(user_id) bot from participants where game_id = $1 order by 2", [G]);
  const mine = teams.filter((t) => t.bot).map((t) => { const b = bots.find((x) => x.code === t.code)!; b.id[G] = t.id; return b; });
  const human = teams.find((t) => t.user_id && !t.bot);
  const chars = new Map<Bot, Char>(mine.map((b) => [b, charOf(setup.teams.find((t) => t.code === b.code)!.style, setup, rng)]));
  const [{ user_id: hostId }] = await q<{ user_id: string }>("select user_id from participants where game_id = $1 and is_admin and _is_bot(user_id)", [G]);
  const host = mine.find((b) => teams.find((t) => t.user_id === hostId)!.code === b.code)!;
  const code = (id: string | null) => teams.find((t) => t.id === id)?.code ?? "nobody", byId = (id: string | null) => mine.find((b) => b.id[G] === id);
  interface P { id: number; name: string; team: string; abroad: boolean; capped: boolean; star: boolean }
  const all = new Map((await q<P>("select id, name, ipl_team team, is_overseas abroad, is_capped capped, id in (select player_id from marquee_players where game_id = $1) star from players order by id", [G]))
    .map((p) => [p.id, { ...p, worth: Math.round(p.star ? 700 + rand(1100) : p.capped ? 150 + rand(rand(3) ? 350 : 900) : 30 + rand(rand(4) ? 170 : 500)) }]));
  const spread = 0.1 + setup.chance / 125; // how differently they see the same player
  const taste = new Map(mine.map((b) => [b, new Map([...all.keys()].map((id) => [id, 1 - spread / 2 + rng() * spread]))]));
  const worth = (b: Bot, id: number) => { const p = all.get(id)!, c = chars.get(b)!; return Math.round(p.worth * taste.get(b)!.get(id)! * c.greed * (p.worth > 700 ? c.stars : p.capped ? 1 : 2 - c.stars)); };
  const slow = setup.speed === "fast" ? (human ? 0.6 : 0) : setup.speed === "slow" ? 2 : 1;
  const think = () => (slow ? sleep(slow * (600 + rng() * 2600)) : Promise.resolve());

  const ask = async (b: Bot, fn: string, args: object = {}) => {
    const r = await b.rpc(G, fn, args); times.push(r.ms);
    if (r.error?.message.startsWith("network:") || r.error?.message.startsWith("HTTP 5")) { net++; await sleep(1000); }
    else if (r.error && !FINE.has(r.error.message)) await log(G, "bug", `${b.code} called ${fn} and got "${r.error.message}". Sent: ${JSON.stringify(args).slice(0, 200)}`);
    return r;
  };
  let net = 0, refused = 0, looking = Promise.resolve();
  /** Something the app must say no to. */
  const refuse = async (b: Bot, what: string, fn: string, args: object, answers: string[]) => {
    const r = await b.rpc(G, fn, args), said = r.error?.message;
    if (said && (answers.includes(said) || said.startsWith("network:"))) refused++;
    else await log(G, "bug", `${what}: expected ${answers.join(" or ")}, but ${said ? `the answer was "${said}"` : "it was allowed"}.`);
  };
  const read = async (id: number) => (await q<Lot & { left: number | null }>("select l.*, extract(epoch from l.deadline - clock_timestamp()) * 1000 as left from lots l where id = $1", [id]))[0];
  const wrong = async (when: string) => (await q<{ n: number }>("select _bot_check($1, $2) n", [G, when]))[0].n;
  const chat = (b: Bot, body: string, room = "main") => b.rpc(G, "send_chat", { p_body: body, p_room: room });

  // Three phones listen; more would only use up the plan's live messages.
  const phones = new Map<Bot, Phone>(); let heard = 0, missed = 0;
  for (const b of mine.slice(0, 3)) phones.set(b, await Phone.open(b, G));

  // 1. Retentions. A person gets the time he needs.
  const [{ begun }] = await q<{ begun: boolean }>("select exists (select 1 from lots where game_id = $1 and status <> 'queued') or finished begun from auction_state where game_id = $1", [G]);
  if (!begun && !(facts.kept as number[] | undefined)?.includes(G)) {
    let kept = 0;
    for (const b of mine) {
      const own = [...all.values()].filter((p) => p.team === b.code).sort((x, y) => worth(b, y.id) - worth(b, x.id)), k = Math.min(5, rand(6));
      const ids = [...own.filter((p) => p.capped).slice(0, k), ...own.filter((p) => !p.capped).slice(0, Math.min(6 - k, rand(3)))].map((p) => p.id);
      await ask(b, "keep_players", { p_players: ids }); kept += ids.length;
      if (lucky(setup.mischief)) {
        const other = [...all.values()].find((p) => p.team !== b.code)!;
        await refuse(b, `${b.code} keeps a player of another team`, "keep_players", { p_players: [other.id] }, ["not_from_own_franchise"]);
        await refuse(b, `${b.code} keeps seven players`, "keep_players", { p_players: own.slice(0, 7).map((p) => p.id) }, ["too_many_retentions"]);
      }
      const [c] = await q<{ rtm_cards: number; n: number }>("select rtm_cards, (select count(*)::int from ownerships where participant_id = p.id and valid_to is null) n from participants p where id = $1", [b.id[G]]);
      if (c.n !== ids.length || c.rtm_cards !== 6 - ids.length) await log(G, "bug", `${b.code} kept ${ids.length} players, but has ${c.n} and ${c.rtm_cards} RTM cards.`);
    }
    facts.kept = [...((facts.kept as number[]) ?? []), G];
    await log(G, "info", `The bots kept ${kept} players.`);
    if (human) {
      await log(G, "info", `Waiting for ${human.code}: choose whom you keep, then tap "I'm ready".`);
      await chat(host, "Choose the players you keep. We start when you're ready.");
      for (let i = 0; i < 1200 && !go && !stop; i++) await sleep(1000);
      if (!go && !stop) await log(G, "info", "Nobody tapped \"I'm ready\" in 20 minutes, so the auction starts.");
    }
    await wrong("After the retentions");
  }
  if (until === "retentions" || stop) return end();

  // 2. The auction.
  const money = new Map<string, { purse: number; n: number; abroad: number }>();
  const look = async () => { for (const r of await q<{ participant_id: string; purse_lakh: number; squad_count: number; overseas_count: number }>("select participant_id, purse_lakh, squad_count, overseas_count from squad_summary where game_id = $1", [G])) money.set(r.participant_id, { purse: Number(r.purse_lakh), n: Number(r.squad_count), abroad: Number(r.overseas_count) }); };
  const timer = human && setup.speed === "fast" ? 10 : setup.speed === "slow" ? 30 : 20;
  let up = 0, sold = 0, spent = 0;

  const mischief = async (lot: Lot, when: "live" | "over") => {
    const b = pick(mine.filter((x) => x !== host).length ? mine.filter((x) => x !== host) : mine), base = { p_lot_id: lot.id };
    if (when === "over") return pick([
      () => refuse(b, `A bid on ${all.get(lot.player_id)!.name} after he was gone`, "place_bid", { ...base, p_amount_lakh: 9000 }, ["lot_not_open"]),
      () => refuse(b, "A trade during the auction", "trade_offer", { p_to: teams.find((t) => t.id !== b.id[G])!.id, p_give: [], p_get: [lot.player_id], p_give_lakh: 10, p_get_lakh: 0 }, ["trades_closed", "nobody_there"]),
      () => refuse(b, "A Power Surge during the auction", "declare_power", { p_match_id: 1, p_kind: "surge" }, ["season_not_started"]),
      () => refuse(b, "New retentions after the start", "keep_players", { p_players: [] }, ["retentions_locked"]),
      () => refuse(b, "An empty chat message", "send_chat", { p_body: "   ", p_room: "auction" }, ["invalid_message", "too_fast"]),
      () => refuse(b, "A bid on a player who isn't there", "place_bid", { p_lot_id: 2_000_000_000, p_amount_lakh: 100 }, ["lot_not_found"]),
      async () => { await ask(b, "send_chat", { p_body: pick(["<b>hi</b> 🏏", "'; drop table lots; --", "😀".repeat(60), "नमस्ते", "a\nb\nc"]), p_room: "auction" }); },
      async () => { const [x, p] = pick([...phones]); p.close(); await sleep(300); phones.set(x, await Phone.open(x, G)); }, // his phone lost its connection
      async () => { // the wrong button: the last sale is taken back and he goes up again
        const r = await ask(host, "admin_undo_last"); if (r.error) return;
        await log(G, "info", `The host took back what happened with ${all.get(lot.player_id)!.name}.`); await wrong(`After taking back ${all.get(lot.player_id)!.name}`);
      },
    ])();
    const min = step(lot);
    await pick([
      () => refuse(b, "A bid below the minimum", "place_bid", { ...base, p_amount_lakh: min - 1 }, ["bid_too_low", "already_leading", "time_up", "lot_not_open"]),
      () => refuse(b, "A bid above the purse", "place_bid", { ...base, p_amount_lakh: 999_999 }, ["insufficient_purse", "squad_full", "overseas_full", "already_leading", "time_up", "lot_not_open"]),
      () => refuse(b, "Someone who is no host uses the hammer", "host_hammer", {}, ["admin_only"]),
      () => refuse(b, "Someone who is no host starts the next player", "host_start_lot", {}, ["admin_only"]),
      () => refuse(host, "A second player up at the same time", "host_start_lot", {}, ["lot_in_progress"]),
      () => refuse(b, "A bid without an amount", "place_bid", { ...base, p_amount_lakh: null }, ["bid_too_low", "already_leading", "time_up", "lot_not_open"]),
      () => refuse(b, "An RTM answer when there is no RTM", "rtm_respond", { p_use: true }, ["no_rtm_offer"]),
      async () => { const lead = byId(lot.leader_id); if (lead) await refuse(lead, "The leader bids against himself", "place_bid", { ...base, p_amount_lakh: min }, ["already_leading", "lot_not_open", "time_up"]); },
      async () => { // the same bid from two phones in the same instant: exactly one may win
        const two = mine.filter((x) => x.id[G] !== lot.leader_id && can(x, lot, min)).slice(0, 2); if (two.length < 2 || human) return;
        const r = await Promise.all(two.map((x) => x.rpc(G, "place_bid", { ...base, p_amount_lakh: min }))), won = r.filter((x) => !x.error).length;
        if (won !== 1 && !r.some((x) => /network|time_up|lot_not_open/.test(x.error?.message ?? ""))) await log(G, "bug", `Two equal bids in the same instant, and ${won} of them won.`);
      },
      async () => { // the host takes a call
        if ((await ask(host, "host_pause")).error) return;
        await refuse(b, "A bid while the auction is paused", "place_bid", { ...base, p_amount_lakh: min }, ["lot_not_open"]);
        await sleep(400); await ask(host, "host_resume");
      },
    ])();
  };
  const can = (b: Bot, lot: Lot, amount: number) => { const m = money.get(b.id[G])!, p = all.get(lot.player_id)!; return m.n < 25 && !(p.abroad && m.abroad >= 8) && amount <= m.purse; };
  const wants = (b: Bot, lot: Lot) => {
    const m = money.get(b.id[G])!, c = chars.get(b)!; if (b.id[G] === lot.leader_id || !can(b, lot, step(lot))) return false;
    // Keep something for the rest of the squad, and never spend nearly everything on one star.
    const need = Math.max(0, 19 - m.n), spare = Math.min(m.purse - need * 90, m.n < 16 ? m.purse * 0.4 : m.purse);
    // The emptier the squad, the more a player is worth; whoever has plenty lets the others have a turn.
    const hunger = m.n < 18 ? (m.purse > need * 400 ? 1.4 : 1) + (18 - m.n) / 12 : m.n < 21 ? 0.7 : 0.35;
    return step(lot) <= Math.min(worth(b, lot.player_id) * hunger, spare) && rng() > c.lazy;
  };

  /** Plays the player who is up until he is gone. Copes with whatever a person does meanwhile. */
  const finishLot = async (id: number) => {
    let bids = 0, nasty = lucky(setup.mischief), pausedAt = 0, told: (Lot & { left: number | null }) | null = null;
    // Every answer brings the player's state along. Reading it once more costs a trip to India, so that is only for when a person may have done something.
    const hear = (a: { data: (Lot & { deadline: string | null; server_now: number }) | null }[]) => { const l = a.map((x) => x.data).filter((x) => x?.id === id).sort((x, y) => y!.version - x!.version)[0]; told = l && !slow ? { ...l, left: l.deadline ? Date.parse(l.deadline) - l.server_now : null } : null; };
    for (;;) {
      const lot: Lot & { left: number | null } = told ?? await read(id), over = (lot.left ?? 1) <= 0; told = null;
      if (lot.status === "paused") { pausedAt ||= Date.now(); if (Date.now() - pausedAt > 120_000) { await ask(host, "host_resume"); pausedAt = 0; } else await sleep(1000); continue; }
      pausedAt = 0;
      if (lot.status === "live") {
        if (over) { await ask(pick(mine), "tick", { p_lot_id: id }); await sleep(slow ? 400 : 50); continue; }
        if (nasty) { nasty = false; await mischief(lot, "live"); continue; }
        const some = mine.filter((b) => wants(b, lot)).sort(() => rng() - 0.5).slice(0, human ? 1 : 3);
        if (!some.length) { if (slow) { await sleep(Math.min(700, Math.max(50, lot.left ?? 700))); } else hear([await ask(host, "host_hammer")]); continue; }
        await think();
        const r = await Promise.all(some.map((b) => { const room = worth(b, lot.player_id) - step(lot), m = money.get(b.id[G])!, extra = room > 400 && m.purse > 4000 ? 150 : room > 150 && m.purse > 2500 ? 50 : 0; return ask(b, "place_bid", { p_lot_id: id, p_amount_lakh: Math.min(step(lot) + extra, m.purse) }); }));
        const n = r.filter((x) => !x.error).length; bids += n; hear(r);
        if (!n && !slow) hear([await ask(host, "host_hammer")]);
        continue;
      }
      if (["rtm_offer", "rtm_raise", "rtm_decide"].includes(lot.status)) {
        const who = byId(lot.status === "rtm_raise" ? lot.leader_id : lot.rtm_holder_id), p = lot.player_id, now = lot.current_lakh!;
        if (over) { await ask(pick(mine), "tick", { p_lot_id: id }); await sleep(200); continue; }
        if (!who || lucky(chars.get(who)!.lazy * 10)) { await sleep(Math.min(1000, Math.max(50, lot.left ?? 1000))); if (who) await sleep(Math.max(0, lot.left ?? 0)); continue; } // a person, or a bot that is asleep: the clock decides
        await think();
        const m = money.get(who.id[G])!;
        if (nasty) { nasty = false; const x = mine.find((b) => b !== who); if (x) await refuse(x, "Someone else answers the RTM", lot.status === "rtm_raise" ? "rtm_raise" : lot.status === "rtm_offer" ? "rtm_respond" : "rtm_decide", lot.status === "rtm_raise" ? { p_amount_lakh: now + 100 } : lot.status === "rtm_offer" ? { p_use: true } : { p_match: true }, ["not_rtm_holder", "not_buyer", "time_up"]); }
        if (lot.status === "rtm_offer") hear([await ask(who, "rtm_respond", { p_use: worth(who, p) * 1.2 >= now && m.purse - now > (17 - m.n) * 40 })]);
        else if (lot.status === "rtm_raise") { const more = worth(who, p) * 1.3 > now + 100 && m.purse > now + 100 && lucky(50); hear([await ask(who, "rtm_raise", { p_amount_lakh: more ? now + 100 : null })]); }
        else hear([await ask(who, "rtm_decide", { p_match: now <= worth(who, p) * 1.4 && now <= m.purse })]);
        continue;
      }
      return { lot, bids };
    }
  };

  /** Everyone still waiting in this part of the auction. False when the run was stopped. */
  const part = async (room: "marquee" | "main") => {
    const [st] = await q<{ open_room: string | null; up: number | null }>("select open_room, (select id from lots where game_id = $1 and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) up from auction_state where game_id = $1", [G]);
    if (st.open_room !== room && !st.up) await ask(host, "admin_open_room", { p_room: room });
    await ask(host, "host_set_timer", { p_seconds: timer });
    let id = st.up;
    await look();
    for (;;) {
     
      if (stop && !id) return false;
      if (!id) {
        const [s] = await Promise.all([host.rpc(G, "host_start_lot"), look()]);
        if (s.error?.message === "no_queued_lots") return true;
        if (s.error) {
          if (s.error.message === "room_closed") { await log(G, "info", "The auction was closed by hand."); return false; }
          if (s.error.message !== "lot_in_progress") { await log(G, "bug", `The next player didn't come up: ${s.error.message}`); await sleep(3000); if (++stuck > 3) throw new Error(`Stuck: ${s.error.message}`); continue; }
          id = (await q<{ id: number }>("select id from lots where game_id = $1 and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')", [G]))[0]?.id ?? null; continue; // a person was faster
        }
        id = (s.data as Lot).id; up++; stuck = 0;
      }
      const { lot, bids } = await finishLot(id), p = all.get(lot.player_id)!;
      const x = lot as unknown as { sold_to: string | null; sold_lakh: number; sold_via: string }, checked = wrong(`After ${p.name}`);
      if (lot.status === "sold") { sold++; spent += x.sold_lakh; await log(G, "info", `${p.name}: ${code(x.sold_to)}, ${say.cr(x.sold_lakh)}${x.sold_via === "rtm" ? " with RTM" : ""} (${bids} bids).`); }
      else if (lot.status === "unsold") await log(G, "info", `${p.name}: unsold.`);
      for (const [b, phone] of phones) {
        const k = `${id}:${lot.version}`; for (let i = 0; i < 60 && !phone.seen.has(k); i++) await sleep(50);
        if (phone.seen.has(k)) heard++; else { missed++; console.log(`${b.code} didn't hear ${k}`); }
      }
      await checked;
      if (up === 60 || up === 180) lookAround(`during the auction, after ${up} players`);
      if (slow) await sleep(slow * 2500);
      const was = id; id = null;
      if (lucky(setup.mischief / 2)) { await mischief(lot, "over"); const [again] = await q<{ id: number }>("select id from lots where game_id = $1 and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')", [G]); if (again) { id = again.id; if (again.id === was && (await read(was)).status === "paused") await ask(host, "host_resume"); } }
    }
  };
  let stuck = 0;
  const left = async (room: string) => (await q<{ n: number }>("select count(*)::int n from lots l join auction_sets s on s.id = l.set_id where l.game_id = $1 and s.room = $2 and l.status in ('queued', 'live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')", [G, room]))[0].n;
  let [{ finished }] = await q<{ finished: boolean }>("select finished from auction_state where game_id = $1", [G]);
  if (!finished && await left("marquee")) {
    lookAround("before the auction");
    if (!await part("marquee")) return end();
    await log(G, "ok", `The marquee set is over: ${sold} sold for ${say.cr(spent)}.`);
  }
  if (until === "marquee") return end();
  if (!finished) {
    if (!await part("main")) return end();
    const again = `again${G}`;
    if (!facts[again]) { const n = await ask(host, "admin_add_unsold_set"); facts[again] = true; await log(G, "info", `${n.data ?? 0} unsold players come back once.`); if (n.data && !await part("main")) return end(); }
    await ask(host, "admin_finish_auction"); finished = true;
    const sizes = await q<{ c: string; n: number; purse: number }>("select p.franchise_code c, p.purse_lakh purse, count(o.id)::int n from participants p left join ownerships o on o.participant_id = p.id and o.valid_to is null where p.game_id = $1 group by 1, 2 order by 1", [G]);
    await log(G, await wrong("After the auction") ? "info" : "ok", `The auction is over: ${up} times a player was up, ${sold} sold for ${say.cr(spent)}. Squads: ${sizes.map((s) => `${s.c} ${s.n} (${say.cr(s.purse)} left)`).join(", ")}.`);
    await chat(host, "Auction finished! Trades are open.");
    lookAround("after the auction");
  }
  if (until === "auction" || stop) return end();

  // 3. Trades, then the season. These run in the database, through the same functions a phone calls.
  const [{ n: matches }] = await q<{ n: number }>("select count(*)::int n from matches where game_id = $1", [G]);
  if (!matches) {
    for (let i = 0; i < 8; i++) { await q("select _bots_offer($1, 8)", [G]); }
    const [t] = await q<{ n: number; yes: number }>("select count(*)::int n, count(*) filter (where status = 'accepted')::int yes from trades where game_id = $1", [G]);
    await log(G, await wrong("After the trades") ? "info" : "ok", `${t.n} offers, ${t.yes} trades.`);
  }
  if (until === "trades" || stop) return end();
  if (!matches) await q("select _bot_season($1, $2)", [G, setup.season]);
  if (until === "all") {
    for (let togo = 1; togo && !stop;) { const [{ r }] = await q<{ r: { left: number } }>("select _bots_process($1, 5) r", [G]); togo = r.left; }
    const [w] = await q<{ v: { value: { rows: { participant_id: string; points: number }[] } } }>("select _bot_act($1, $2, 'leaderboard()') v", [G, mine[0].id[G]]);
    if (!stop) await log(G, "ok", `The season is over. ${code(w.v.value.rows[0].participant_id)} wins with ${w.v.value.rows[0].points} points.`);
  } else await log(G, "info", "The season is ready. Open the game, Matches, and process one match after another.");
  lookAround("in the season");
  return end();

  /** In the background, so nobody waits for it. */
  function lookAround(when: string) { looking = looking.then(() => browse(when)); }
  async function end() {
    await looking;
    for (const p of phones.values()) p.close();
    if (heard + missed) await log(G, missed ? "bug" : "ok", missed ? `${missed} of ${heard + missed} live messages never reached a phone. It would have caught up by itself within 15 seconds.` : `Every phone heard every sale (${heard}).`);
    if (refused) await log(G, "ok", `${refused} forbidden things were refused with the right answer.`);
    if (net) await log(G, "info", `${net} calls failed on the network and were tried again later.`);
  }

  /** Opens every page like a person would, in a real browser, and notes whatever goes wrong there. */
  async function browse(when: string) {
    if (!SITE || nr > 1) return;
    try {
      const { chromium, devices } = await import("@playwright/test");
      const jar = new Map<string, string>(), b = pick(mine.filter((x) => x !== host).length ? mine.filter((x) => x !== host) : mine);
      const c = createServerClient(url!, key!, { cookies: { getAll: () => [...jar].map(([name, value]) => ({ name, value })), setAll: (l) => l.forEach((x) => jar.set(x.name, x.value)) } });
      await c.auth.setSession({ access_token: b.token, refresh_token: "not-needed" });
      const chrome = await chromium.launch(), ctx = await chrome.newContext({ ...devices["Pixel 7"], timezoneId: "Asia/Kolkata" }), found = new Set<string>();
      try {
        await ctx.addCookies([...jar].map(([name, value]) => ({ name, value: encodeURIComponent(value), url: SITE })));
        const page = await ctx.newPage(); let at = "";
        page.on("pageerror", (e) => found.add(`${at}: ${e.message}`));
        page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource|WebSocket/.test(m.text())) found.add(`${at}: ${m.text().slice(0, 200)}`); });
        page.on("response", (r) => { if (r.status() >= 400) found.add(`${at}: ${new URL(r.url()).pathname} answered ${r.status()}`); });
        at = "Opening the game";
        await page.goto(`${SITE}/g/${G}`, { waitUntil: "load", timeout: 30_000 });
        for (const h of ["auction", "leaderboard", "matches", "squad", "players", "trades", "more", "rulebook"]) {
          at = `Page ${h}`; await page.evaluate((x) => { location.hash = x; }, h); await page.waitForTimeout(1200);
          const text = await page.locator("main").innerText(); if (/Couldn’t load|undefined|NaN|\[object|went wrong/.test(text)) found.add(`${at} shows: ${/.{0,40}(Couldn’t load|undefined|NaN|\[object|went wrong).{0,40}/.exec(text)?.[0]}`);
          const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (wide > 1) found.add(`${at} is ${wide} pixels too wide for a phone`);
        }
      } finally { await chrome.close(); }
      for (const f of found) await log(G, "bug", `In the browser ${when}. ${f}`);
      if (!found.size) await log(G, "ok", `All pages opened well in a real browser ${when}.`);
    } catch (e) { await log(G, "info", `The browser check ${when} didn't work: ${(e as Error).message.split("\n")[0]}`); }
  }
}

let status = "done", timer: ReturnType<typeof setInterval> | undefined, pulse: ReturnType<typeof setInterval> | undefined;
try {
  await beat();
  // Shows that the run is alive, and hears "Stop" and "I'm ready", whatever the games are doing.
  pulse = setInterval(() => void beat().catch((e) => { if ((e as Error).message === "The run was deleted.") stop = true; else console.log("beat:", (e as Error).message); }), 3000);
  for (const y of [2025, 2026]) {
    if ((await q<{ n: number }>("select count(*)::int n from bot_seasons where season = $1", [y]))[0].n === 74) continue;
    const { matches } = JSON.parse(readFileSync(`scripts/bots/season-${y}.json`, "utf8")) as { matches: object[] };
    await q("delete from bot_seasons where season = $1", [y]);
    await q("insert into bot_seasons select $1, (m ->> 'no')::int, m ->> 'stage', m ->> 'home', m ->> 'away', (m ->> 'date')::date, (m ->> 'abandoned')::boolean, m -> 'players' from jsonb_array_elements($2::jsonb) m", [y, JSON.stringify(matches)]);
  }
  psql("-f", "scripts/bots/accounts.sql");
  const bots: Bot[] = [];
  const signIn = async (code: string) => { const { data, error } = await createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } }).auth.signInWithPassword({ email: `${code.toLowerCase()}@robots.ipl2027.test`, password }); if (error) throw error; return data.session.access_token; };
  const games = await q<{ id: number }>("select id from games where bot_run = $1 and made_by = 'bots' order by id", [RUN]);
  if (!games.length) throw new Error("This run has no games any more.");
  // Every free team gets a bot; the first of them hosts.
  await q("update participants p set user_id = u.id, display_name = p.franchise_code || ' bot' from auth.users u, games g where g.id = p.game_id and g.bot_run = $1 and p.user_id is null and u.email = lower(p.franchise_code) || '@robots.ipl2027.test'", [RUN]);
  await q("update participants p set is_admin = true where p.id in (select distinct on (x.game_id) x.id from participants x join games g on g.id = x.game_id where g.bot_run = $1 and _is_bot(x.user_id) and not exists (select 1 from participants y where y.game_id = x.game_id and y.is_admin and _is_bot(y.user_id)) order by x.game_id, x.franchise_code)", [RUN]);
  for (const { code } of setup.teams) bots.push(new Bot(code, await signIn(code)));
  timer = setInterval(() => void Promise.all(bots.map(async (b) => { b.token = await signIn(b.code); })).catch((e) => console.log("sign in again:", (e as Error).message)), 40 * 60_000); // a login lasts an hour
  await log(null, "info", `${bots.length} bots are signed in. Playing until: ${reached(until)}.`);
  const r = await Promise.allSettled(games.map((g, i) => play(g.id, i + 1, bots)));
  for (const [i, x] of r.entries()) if (x.status === "rejected") { status = "failed"; await log(games[i].id, "bug", `This game stopped: ${(x.reason as Error).message}`); console.error(x.reason); }
  const t = stat(times); facts.calls = ((facts.calls as number) ?? 0) + t.n; facts.typical_ms = t.mid; facts.slowest_ms = t.max;
  await log(null, t.mid < 1500 ? "ok" : "info", `${t.n} calls to the app: typically ${t.mid} ms, the slowest twentieth ${t.p95} ms, the worst ${t.max} ms (from a machine in the US).`);
  if (stop) { status = "stopped"; await log(null, "info", "Stopped by hand."); }
} catch (e) {
  status = "failed"; console.error(e);
  await log(null, "bug", `The run stopped: ${(e as Error).message}`).catch(() => undefined);
} finally {
  clearInterval(timer); clearInterval(pulse);
  await q("update bot_runs set status = $2, facts = $3, beat_at = now() where id = $1", [RUN, status, JSON.stringify(facts)]).catch(console.error);
  await db.end();
}
process.exit(status === "failed" ? 1 : 0);

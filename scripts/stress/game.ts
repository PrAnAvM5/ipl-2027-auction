// The "Game by bots": nine players and an admin play a whole game through the same door as the app. Two of them leave
// halfway, one is lazy, they chat, bargain and get injured. On staging it stops after the trades and the game stays there
// to look at. With SEASON=<file or "made-up"> it goes on through an IPL season; that needs a database of its own.
import { readFileSync } from "node:fs";
import { type Bot, check, type Lot, Phone, psql, rand, say, signIn, sleep, step } from "./bots.ts";

const SEASON = process.env.SEASON ?? "";
if (SEASON && !/localhost|127\.0\.0\.1/.test(process.env.DB_URL!)) throw new Error("The season is for a throwaway database: all games share the IPL matches.");
const NAME = "Game by bots", cr = (n: number) => `₹${n / 100} Cr`, pick = <T>(a: T[]): T => a[rand(a.length)], DAY = 864e5;
interface P { id: number; name: string; role: string; team: string; abroad: boolean; capped: boolean; base: number; worth: number }
interface Char { style: string; greed: number; stars: number; lazy: number }
const CHARS: Char[] = [
  { style: "admin, calm and careful", greed: 1, stars: 1, lazy: 0.1 }, { style: "goes for stars", greed: 1.25, stars: 1.5, lazy: 0.15 },
  { style: "waits for bargains", greed: 0.75, stars: 0.6, lazy: 0.1 }, { style: "bids on everyone", greed: 1.05, stars: 1, lazy: 0 },
  { style: "loves young players", greed: 0.95, stars: 0.8, lazy: 0.15 }, { style: "spends early", greed: 1.35, stars: 1.2, lazy: 0.1 },
  { style: "steady", greed: 1, stars: 1, lazy: 0.2 }, { style: "often busy with something else", greed: 0.9, stars: 1, lazy: 0.8 },
  { style: "steady", greed: 1, stars: 1.1, lazy: 0.15 }, { style: "patient", greed: 0.85, stars: 0.9, lazy: 0.1 },
];
const surprises = new Map<string, number>(), refused = new Map<string, number>(), story: string[] = [];
const tell = (s: string) => { story.push(s); console.log(s); };
const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const FINE = /^(bid_too_low|already_leading|lot_not_open|time_up|insufficient_purse|squad_full|overseas_full|not_enough_money|too_many_overseas|player_moved_on|player_taken|asked_first|already_asked|already_changed|none_left|already_declared|already_targeted|not_in_this_match|own_player|nobody_owns_him|too_late|already_paused)$/;

// Only a new Game by bots replaces the old one. The other tests leave it alone: people look at it.
psql("-c", `update public.games set name = 'Bot game' where name in ('Finished bot game', '${NAME}') and exists (select 1 from auth.users where email = 'csk@ipl2027.test')`);
const first = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { bots: number };
psql("-c", `update games set name = '${NAME}' where id = ${first.bots}`);
const G = first.bots, phones = new Map<Bot, Phone>();
const t0 = performance.now();
let finished = false;
try {
  const bots = await signIn([G]), admin = bots[0];
  const chars = new Map(bots.map((b, i) => [b, CHARS[i]] as const));
  for (const b of bots) psql("-c", `update participants set display_name = '${b.code} bot' where id = '${b.id[G]}'`);
  const by = (id: string | null) => bots.find((b) => b.id[G] === id)!;
  const all = new Map<number, P>((JSON.parse(psql("-c", `select json_agg(json_build_object('id', id, 'name', name, 'role', role, 'team', ipl_team, 'abroad', is_overseas, 'capped', is_capped, 'star', id in (select player_id from marquee_players where game_id = ${G}))) from players`)) as (P & { star: boolean })[])
    .map((p) => [p.id, { ...p, base: p.capped ? 200 : 30, worth: Math.round((p.star ? 700 + rand(1100) : p.capped ? 150 + rand(rand(3) ? 350 : 900) : 30 + rand(rand(4) ? 170 : 500))) }]));
  /** What this bot thinks he is worth. Everyone sees the same player a bit differently. */
  const taste = new Map(bots.map((b) => [b, new Map([...all.keys()].map((id) => [id, 0.75 + Math.random() * 0.5]))]));
  const worth = (b: Bot, id: number) => { const p = all.get(id)!, c = chars.get(b)!; return Math.round(p.worth * taste.get(b)!.get(id)! * c.greed * (p.worth > 700 ? c.stars : p.capped ? 1 : 2 - c.stars)); };
  const squad = (b: Bot) => psql("-c", `select player_id from ownerships where participant_id = '${b.id[G]}' and valid_to is null`).split("\n").filter(Boolean).map(Number);
  const act = async (b: Bot, fn: string, args: object = {}) => {
    const r = await b.rpc(G, fn, args);
    if (r.error) { if (FINE.test(r.error.message)) count(refused, r.error.message); else { count(surprises, `${fn}: ${r.error.message}`); console.log("SURPRISE", b.code, fn, JSON.stringify(args).slice(0, 200), r.error.message); } }
    return r;
  };
  const chat = (b: Bot, body: string, room = "main") => act(b, "send_chat", { p_body: body, p_room: room });
  const here = new Set(bots), heard = { sales: 0, missed: 0 };
  for (const b of bots) phones.set(b, await Phone.open(b, G, undefined, b.id[G]));

  // 1. Retentions, each by its own owner.
  say(`# ${NAME}`); say();
  const kept: Record<string, string[]> = {};
  for (const b of bots) {
    const own = [...all.values()].filter((p) => p.team === b.code).sort((x, y) => worth(b, y.id) - worth(b, x.id));
    const ids = [...own.filter((p) => p.capped).slice(0, rand(5)), ...own.filter((p) => !p.capped).slice(0, rand(3))].map((p) => p.id);
    await act(b, "keep_players", { p_players: ids });
    if (rand(3) === 0 && ids.length > 1) { ids.pop(); await act(b, "keep_players", { p_players: ids }); } // changed his mind
    kept[b.code] = ids.map((i) => all.get(i)!.name);
  }
  await chat(admin, "Retentions are in. Marquee set in a minute, good luck!");
  const cards = JSON.parse(psql("-c", `select json_object_agg(franchise_code, rtm_cards) from participants where game_id = ${G}`)) as Record<string, number>;
  check(bots.every((b) => cards[b.code] === 6 - kept[b.code].length), "everyone kept their own players and got 6 minus that many RTM cards");
  tell(`Retentions: ${Object.values(kept).flat().length} players kept.`);

  // Two will leave: one during the marquee set, one during the main sets.
  const others = bots.slice(1).filter((b) => chars.get(b)!.lazy < 0.5).sort(() => Math.random() - 0.5), [early, late] = others;
  const sales: { n: number; name: string; to: string; lakh: number; via: string; bids: number }[] = [];
  const money = new Map(bots.map((b) => [b, { purse: 0, n: 0, abroad: 0 }]));
  const look = (lot = 0) => { let v = 0; for (const r of psql("-c", `select participant_id, purse_lakh, squad_count, overseas_count from squad_summary where game_id = ${G} union all select null, version, 0, 0 from lots where id = ${lot}`).split("\n")) { const [id, p, n, o] = r.split("|"); if (id) money.set(by(id), { purse: +p, n: +n, abroad: +o }); else v = +p; } return v; };
  look();
  const rtm = { offered: 0, used: 0, raised: 0, silent: 0 };
  let up = 0, unsold = 0;

  const playOne = async (): Promise<boolean> => {
    const s = await admin.rpc(G, "host_start_lot");
    if (s.error) { if (s.error.message !== "no_queued_lots") count(surprises, `host_start_lot: ${s.error.message}`); return false; }
    let lot = s.data as Lot; up++;
    const p = all.get(lot.player_id)!; let bids = 0;
    if (rand(60) === 0) { await act(admin, "host_pause"); await sleep(300); lot = (await act(admin, "host_resume")).data; await chat(admin, "Sorry, phone call. We go on."); }
    for (let quiet = 0; quiet < 1;) {
      const want = [...here].filter((b) => {
        const m = money.get(b)!, c = chars.get(b)!; if (b.id[G] === lot.leader_id || m.n >= 25 || (p.abroad && m.abroad >= 8)) return false;
        const need = Math.max(0, 19 - m.n), spare = m.purse - need * 60; // keep something for the rest of the squad
        return step(lot) <= Math.min(worth(b, p.id) * (m.n < 18 && m.purse > need * 400 ? 1.4 : 1), spare) && Math.random() > c.lazy;
      });
      if (!want.length) { quiet++; continue; }
      const now = lot, some = want.sort(() => Math.random() - 0.5).slice(0, 3); // up to three thumbs in the same moment
      const jump = (b: Bot) => { const room = worth(b, p.id) - step(now); return step(now) + (room > 400 ? 150 : room > 150 ? 50 : 0); };
      const r = await Promise.all(some.map((b) => act(b, "place_bid", { p_lot_id: now.id, p_amount_lakh: Math.min(jump(b), money.get(b)!.purse) })));
      for (const x of r) if (!x.error) { bids++; if (x.data.version > lot.version) lot = x.data; }
      if (r.every((x) => x.error)) quiet++;
    }
    lot = (await act(admin, "host_hammer")).data ?? lot;
    if (lot.status === "rtm_offer") {
      rtm.offered++;
      const holder = by(lot.rtm_holder_id), buyer = by(lot.leader_id), m = money.get(holder)!;
      if (!here.has(holder)) { rtm.silent++; await sleep(20_500); lot = (await act(admin, "tick", { p_lot_id: lot.id })).data ?? lot; } // nobody answers: the clock decides
      else if (worth(holder, p.id) * 1.2 >= lot.current_lakh! && m.purse - lot.current_lakh! > (17 - m.n) * 40) {
        rtm.used++; await act(holder, "rtm_respond", { p_use: true });
        const more = here.has(buyer) && worth(buyer, p.id) * 1.3 > lot.current_lakh! + 100 && money.get(buyer)!.purse > lot.current_lakh! + 100 && rand(2);
        if (more) rtm.raised++;
        lot = (await act(buyer, "rtm_raise", more ? { p_amount_lakh: lot.current_lakh! + 100 } : {})).data ?? lot;
        if (lot.status === "rtm_decide") lot = (await act(holder, "rtm_decide", { p_match: lot.current_lakh! <= worth(holder, p.id) * 1.4 })).data ?? lot;
      } else lot = (await act(holder, "rtm_respond", { p_use: false })).data ?? lot;
    }
    const [status, to, lakh, via] = psql("-c", `select status, sold_to, sold_lakh, sold_via from lots where id = ${lot.id}`).split("|");
    if (status === "sold") {
      sales.push({ n: up, name: p.name, to: by(to).code, lakh: +lakh, via, bids });
      if (+lakh >= 1500) await chat(pick([...here]), pick(["Wow", "That's a lot of money!", "Too rich for me", "Well played"]), "auction");
      if (rand(80) === 0) { await act(admin, "admin_undo_last"); sales.pop(); tell(`The admin took back the sale of ${p.name} and sold him again.`); // the wrong button, put right
        let again = (await act(admin, "host_resume")).data as Lot | null; if (again?.status === "live") again = (await act(admin, "host_hammer")).data; // or his old team has to answer again
        for (let i = 0; i < 4 && again && again.status.startsWith("rtm_"); i++) { await sleep(20_500); again = (await act(admin, "tick", { p_lot_id: lot.id })).data; }
        const [, t2, l2, v2] = psql("-c", `select status, sold_to, sold_lakh, sold_via from lots where id = ${lot.id}`).split("|"); if (t2) sales.push({ n: up, name: p.name, to: by(t2).code, lakh: +l2, via: v2, bids }); }
    } else if (status === "unsold") unsold++; else count(surprises, `ended as ${status}`);
    const v = look(lot.id); await sleep(60);
    for (const b of here) { heard.sales++; const phone = phones.get(b)!; for (let i = 0; i < 40 && !phone.seen.has(`${lot.id}:${v}`); i++) await sleep(50); if (!phone.seen.has(`${lot.id}:${v}`)) heard.missed++; }
    return true;
  };
  const leave = async (b: Bot, when: string, out: boolean) => {
    here.delete(b); phones.get(b)!.close();
    tell(`${b.code} left ${when} with ${squad(b).length} players.`);
    await chat(admin, `${b.code} isn't answering any more.`);
    if (out) { const had = squad(b); await act(admin, "admin_disqualify", { p_participant: b.id[G] }); check(squad(b).length === 0 && had.every((id) => psql("-c", `select count(*) from lots where game_id = ${G} and player_id = ${id} and status = 'queued'`) === "0"), `${b.code} is out: its ${had.length} players are unsold and stay out of the running auction`); }
  };

  // 2. Marquee set, 3. main sets, 4. unsold players once more.
  await act(admin, "admin_open_room", { p_room: "marquee" });
  const stars = Number(psql("-c", `select count(*) from lots where game_id = ${G} and status = 'queued' and set_id in (select id from auction_sets where room = 'marquee')`)), leaveAt = 5 + rand(stars - 8);
  for (let i = 0; await playOne(); i++) if (i === leaveAt) await leave(early, "during the marquee set", true);
  tell(`Marquee set: ${sales.length} sold for ${cr(sales.reduce((n, s) => n + s.lakh, 0))}.`);
  await act(admin, "admin_open_room", { p_room: "main" });
  for (let i = 0; await playOne(); i++) if (i === 60) await leave(late, "during the main sets", false); // the admin forgets about him
  const back = (await act(admin, "admin_add_unsold_set")).data as number, before = sales.length;
  while (await playOne());
  tell(`Unsold players came back: ${back}, and ${sales.length - before} found a team.`);
  await act(admin, "admin_finish_auction");
  const minutes = Math.round((performance.now() - t0) / 60000);
  await chat(admin, "Auction finished! Trades are open.");
  const sizes = () => Object.fromEntries(bots.map((b) => [b.code, squad(b).length]));
  const afterAuction = sizes();
  tell(`Auction finished in ${minutes} minutes: ${up} times a player was up, ${sales.length} sold. Squads: ${Object.entries(afterAuction).map(([c, n]) => `${c} ${n}`).join(", ")}.`);
  check(JSON.parse(psql("-c", `select json_build_object('n', count(*)) from (select player_id from ownerships where game_id = ${G} and valid_to is null group by 1 having count(*) > 1) x`)).n === 0, "nobody is in two squads");
  check(heard.missed === 0, `every phone heard every sale (${heard.sales - heard.missed} of ${heard.sales})`);

  // 5. Trades. They write to each other first.
  const deals: { text: string; kind: string }[] = []; let offers = 0, badMoney = 0;
  const own: { id: number; b: Bot; from: number; to: number }[] = []; // our own books, for the points
  let gone = 0; // how much time has gone by in this game
  const now = () => Date.now() + gone;
  for (const b of bots) for (const id of squad(b)) own.push({ id, b, from: 0, to: Infinity });
  const monday = () => Number(psql("-c", "select floor(extract(epoch from _next_monday()) * 1000)")) + gone;
  const price = (id: number) => Number(psql("-c", `select price_lakh from ownerships where game_id = ${G} and player_id = ${id} and valid_to is null`));
  const purse = (b: Bot) => Number(psql("-c", `select purse_lakh from participants where id = '${b.id[G]}'`));
  const active = () => [...here].filter((b) => psql("-c", `select out_at is null from participants where id = '${b.id[G]}'`) === "t");
  const trade = async (a: Bot, b: Bot, give: number[], get: number[], pay: number, ask: number) => {
    if ((!give.length && !pay) || (!get.length && !ask)) return false; // an empty purse buys nobody
    const names = (l: number[], m: number) => [...l.map((i) => all.get(i)!.name), ...(m ? [cr(m)] : [])].join(" + ");
    const kind = !give.length || !get.length ? "money for a player" : give.length + get.length > 2 ? "one for several" : pay || ask ? "swap with extra money" : "swap";
    await act(a, "team_send", { p_to: b.id[G], p_body: `Would you do ${names(give, pay)} for ${names(get, ask)}?` });
    offers++;
    const [pa, pb] = [purse(a), purse(b)], diff = give.length && get.length ? get.reduce((n, i) => n + price(i), 0) - give.reduce((n, i) => n + price(i), 0) : 0;
    const o = await act(a, "trade_offer", { p_to: b.id[G], p_give: give, p_get: get, p_give_lakh: pay, p_get_lakh: ask });
    if (o.error) return false;
    const from = monday(), gain = give.reduce((n, i) => n + worth(b, i), 0) - get.reduce((n, i) => n + worth(b, i), 0) + (pay - ask + diff) * 0.6;
    const small = squad(b).length <= 18 && get.length > give.length;
    if (gain < -60 || small) { await act(b, "team_send", { p_to: a.id[G], p_body: small ? "I can't miss anyone now." : pick(["No thanks.", "He stays with me.", "Add something and we can talk."]) }); await act(b, "trade_answer", { p_id: o.data, p_accept: false }); return false; }
    const r = await act(b, "trade_answer", { p_id: o.data, p_accept: true });
    if (r.error) return false;
    const net = pay - ask + diff;
    if (purse(a) !== pa - net || purse(b) !== pb + net) badMoney++;
    for (const [l, to] of [[give, b], [get, a]] as const) for (const id of l) { const x = own.find((w) => w.id === id && w.to === Infinity)!; x.to = Math.max(x.from, from); own.push({ id, b: to, from: Math.max(x.from, from), to: Infinity }); }
    deals.push({ kind, text: `${a.code} gave ${names(give, pay)} to ${b.code} for ${names(get, ask)}${diff ? `, and ${diff > 0 ? a.code : b.code} paid the ${cr(Math.abs(diff))} price difference` : ""}` });
    tell(`Trade: ${deals.at(-1)!.text}.`);
    return true;
  };
  const market = async (tries: number) => {
    for (let i = 0; i < tries; i++) {
      const list = active(), a = pick(list), b = pick(list); if (a === b) continue;
      const [x, y] = [squad(a), squad(b)]; if (!x.length || !y.length) continue;
      const wish = [...y].sort((p, q) => worth(a, q) / worth(b, q) - worth(a, p) / worth(b, p)).slice(0, 4), spare = [...x].sort((p, q) => worth(b, q) / worth(a, q) - worth(b, p) / worth(a, p)).slice(0, 4);
      const k = rand(5), extra = pick([0, 0, 50, 100, 200]);
      if (k === 0) { const id = pick(wish); await trade(a, b, [], [id], Math.min(purse(a), Math.round(worth(b, id) * 1.7 / 5) * 5 || 5), 0); }
      else if (k === 1) await trade(a, b, spare.slice(0, 1), wish.slice(0, 2), Math.min(extra, purse(a)), 0);
      else if (k === 2) await trade(a, b, spare.slice(0, 2), wish.slice(0, 1), 0, 0);
      else await trade(a, b, [pick(spare)], [pick(wish)], k === 3 ? Math.min(extra, purse(a)) : 0, 0);
    }
  };
  // Whoever is short buys players, one deal at a time, from teams that have enough.
  for (let round = 0; round < 8; round++) for (const a of active().filter((b) => squad(b).length < 18)) {
    const rich = active().filter((b) => b !== a && squad(b).length > 18); if (!rich.length || purse(a) < 50) continue;
    const b = pick(rich), id = squad(b).sort((p, q) => worth(b, p) - worth(b, q))[rand(3)];
    await trade(a, b, [], [id], Math.min(purse(a), Math.max(30, Math.round(worth(b, id) * 1.8 / 5) * 5)), 0);
  }
  await market(45);
  const last = deals.length ? Number(psql("-c", `select coalesce(max(id), 0) from trades where game_id = ${G} and status = 'accepted'`)) : 0;
  tell(`After the first trades: ${offers} offers, ${deals.length} agreed. Squads: ${Object.entries(sizes()).map(([c, n]) => `${c} ${n}`).join(", ")}.`);
  check(badMoney === 0, `after every trade both purses were exactly right (${deals.length} trades)`);
  check(last > 0, "trades went through");
  const readable = await bots[1].rpc(G, "team_chat", { p_with: bots[2].id[G] });
  check(!readable.error, "private chats open");

  const season = { matches: 0, weeks: 0, checked: 0, wrong: 0, surges: 0, kills: 0, injuries: 0, outs: [] as string[], table: [] as { code: string; points: number; out: boolean }[], real: false };
  if (SEASON) {
    // 6. An IPL season, a week at a time: everything in the database moves seven days back, so the weekdays stay right.
    interface M { cricsheet_id: string; date: string; teams: [string, string]; abandoned: boolean; players: { player_id: number; points: number; breakdown?: object }[]; stage?: string | null; match_no?: number | null }
    let list: M[]; const truth = new Map<string, Map<number, number>>();
    if (SEASON !== "made-up") {
      const f = JSON.parse(readFileSync(SEASON, "utf8")) as { league: [number, string, string | null][]; matches: M[]; second: Record<string, Record<string, number>> };
      const byName = new Map([...all.values()].map((p) => [p.name, p.id])), mine = new Map(f.league.map(([i, n]) => [i, byName.get(n)!])), byC = new Map(f.league.filter((l) => l[2]).map(([, n, c]) => [c!, byName.get(n)!]));
      list = f.matches.map((m) => ({ ...m, players: m.players.map((p) => ({ ...p, player_id: mine.get(p.player_id)! })) })); season.real = true;
      for (const m of list) truth.set(m.cricsheet_id, new Map(Object.entries(f.second[m.cricsheet_id] ?? {}).flatMap(([c, n]) => (byC.has(c) ? [[byC.get(c)!, n] as const] : []))));
    } else {
      const T = bots.map((b) => b.code), start = Date.UTC(2027, 2, 27);
      list = Array.from({ length: 74 }, (_, i) => {
        const a = i % 10, teams: [string, string] = [T[a], T[(a + 1 + (Math.floor(i / 10) % 9)) % 10]];
        const on = teams.flatMap((t) => [...all.values()].filter((p) => p.team === t).sort((x, y) => y.worth * (0.6 + Math.random()) - x.worth * (0.6 + Math.random())).slice(0, 12));
        const m: M = { cricsheet_id: `bots-${i}`, date: new Date(start + Math.floor(i * 0.86) * DAY).toISOString().slice(0, 10), teams, abandoned: i === 23, players: i === 23 ? [] : on.map((p) => ({ player_id: p.id, points: Math.max(-4, Math.round((20 + p.worth / 22) * Math.random() * 1.6) - 3) })) };
        truth.set(m.cricsheet_id, new Map(m.players.map((p) => [p.player_id, p.points]))); return m;
      });
    }
    // The first match is on the same weekday, in the first week that starts at least two days from now.
    const day0 = Date.parse(list[0].date), today = Date.parse(psql("-c", "select (now() at time zone 'Asia/Kolkata')::date"));
    let move = Math.ceil((today + 2 * DAY - day0) / DAY / 7) * 7 * DAY;
    const seen = new Map<string, number>(), startOf = new Map<string, number>();
    const rows = list.map((m, i) => { const d = new Date(Date.parse(m.date) + move).toISOString().slice(0, 10), n = (seen.get(d) ?? 0) + 1; seen.set(d, n);
      const two = list.filter((x) => x.date === m.date).length > 1, at = `${d}T${two && n === 1 ? "15:30" : "19:30"}:00+05:30`; startOf.set(m.cricsheet_id, Date.parse(at)); return { match_no: i + 1, home: m.teams[0], away: m.teams[1], starts_at: at, stage: m.stage ?? "" }; });
    psql("-c", `insert into platform_owners (email, user_id) select email, id from auth.users where email = 'csk@bots.ipl2027.test'`); // only the owner of the app loads the schedule
    await act(admin, "admin_load_fixtures", { p_rows: rows });
    const idOf = new Map(psql("-c", "select match_no, id from matches where match_no is not null").split("\n").map((r) => r.split("|").map(Number) as [number, number]));
    const matchId = (m: M) => idOf.get(list.indexOf(m) + 1)!;
    const plays: { m: string; b: Bot; kind: "surge" | "kill"; target?: number }[] = [];
    const ownerAt = (id: number, t: number) => own.find((o) => o.id === id && o.from <= t && t < o.to)?.b;
    const book = (done: M[]) => { const sum = new Map(bots.map((b) => [b.code, 0]));
      for (const m of done.filter((x) => !x.abandoned)) for (const [id, pts] of truth.get(m.cricsheet_id)!) { const b = ownerAt(id, startOf.get(m.cricsheet_id)!); if (!b || plays.some((c) => c.m === m.cricsheet_id && c.kind === "kill" && c.target === id)) continue;
        sum.set(b.code, sum.get(b.code)! + pts * (plays.some((c) => c.m === m.cricsheet_id && c.kind === "surge" && c.b === b) ? 2 : 1)); }
      return sum; };
    const short = bots.filter((b) => squad(b).length < 18 && b !== early).map((b) => b.code);
    check((await admin.must(G, "room_state")).out.length === 1, `nobody goes out before the first match, although ${short.join(" and ") || "nobody"} ${short.length === 1 ? "is" : "are"} short`);
    tell(`Before the first match: ${short.length ? `${short.join(" and ")} below 18 players` : "every team has 18 players"}.`);
    const lastDay = Math.max(...startOf.values()), done: M[] = [];
    while (now() < lastDay + DAY) {
      season.weeks++;
      const week = list.filter((m) => { const s = startOf.get(m.cricsheet_id)!; return s >= now() && s < now() + 7 * DAY; });
      const people = active();
      if (season.weeks > 1) {
        await market(4);
        if (rand(5) < 3) { // someone gets injured
          const b = pick(people), id = pick(squad(b)), free = [...all.values()].filter((p) => !own.some((o) => o.id === p.id && o.to === Infinity)).sort((x, y) => worth(b, y.id) - worth(b, x.id));
          const sub = free.find((p) => !p.abroad || all.get(id)!.abroad);
          if (sub) { const n = await act(b, "replacement_ask", { p_out: id, p_in: sub.id });
            if (!n.error) { if (rand(6)) { await act(admin, "admin_decide_replacement", { p_id: n.data, p_approve: true });
                const [from] = psql("-c", `select floor(extract(epoch from valid_from) * 1000) from ownerships where game_id = ${G} and player_id = ${sub.id} and valid_to is null`).split("\n").map(Number), x = own.find((w) => w.id === id && w.to === Infinity)!;
                x.to = from + gone; own.push({ id: sub.id, b, from: from + gone, to: Infinity }); season.injuries++; tell(`Week ${season.weeks}: ${all.get(id)!.name} (${b.code}) is injured, ${sub.name} replaces him.`); }
              else await act(admin, "admin_decide_replacement", { p_id: n.data, p_approve: false }); } }
        }
      }
      for (const b of people) for (const m of week) {
        const s = startOf.get(m.cricsheet_id)!, mine = m.teams.flatMap((t) => own.filter((o) => o.b === b && o.from <= s && s < o.to && all.get(o.id)!.team === t));
        if (mine.length >= 4 && rand(3) === 0) { const r = await act(b, "declare_power", { p_match_id: matchId(m), p_kind: "surge" }); if (!r.error) { season.surges++; plays.push({ m: m.cricsheet_id, b, kind: "surge" }); } }
        if (rand(40) === 0) { const rival = own.filter((o) => o.b !== b && o.from <= s && s < o.to && m.teams.includes(all.get(o.id)!.team)).sort((x, y) => all.get(y.id)!.worth - all.get(x.id)!.worth)[0];
          if (rival) { const r = await act(b, "declare_power", { p_match_id: matchId(m), p_kind: "kill", p_target: rival.id }); if (!r.error) { season.kills++; plays.push({ m: m.cricsheet_id, b, kind: "kill", target: rival.id }); tell(`Week ${season.weeks}: ${b.code} used its Kill Switch on ${all.get(rival.id)!.name}.`); } } }
      }
      // Seven days go by.
      for (const c of ["ownerships valid_from valid_to", "trades created_at ends_at answered_at counts_from", "replacements created_at decided_at", "matches starts_at", "chat_messages created_at", "team_messages created_at", "power_cards declared_at"]) { const [t, ...cols] = c.split(" "); psql("-c", `update ${t} set ${cols.map((x) => `${x} = ${x} - interval '7 days'`).join(", ")}`); }
      gone += 7 * DAY; move -= 7 * DAY;
      if (week.length && !season.outs.length && season.weeks <= 2) { // the first match has started: the first phones to notice ask for the check
        const due = (await admin.must(G, "room_state")).check_due as boolean;
        if (due) { await Promise.all(people.map((b) => b.rpc(G, "season_check"))); const ids = (await admin.must(G, "room_state")).out as string[];
          season.outs = ids.map((i) => by(i).code); for (const o of own) if (ids.includes(o.b.id[G])) o.to = o.from; // before the first point, so as if they never played
          const small = bots.filter((b) => here.has(b) && !ids.includes(b.id[G]) && squad(b).length < 18);
          check(small.length === 0 && short.every((c) => season.outs.includes(c)), `the first match started, and every team below 18 went out: ${season.outs.join(", ")}`); tell(`The first match started. Out: ${season.outs.join(", ")}.`); }
      }
      if (week.length) {
        psql("-c", `select _import_matches($j$${JSON.stringify(week.map((m) => ({ ...m, date: new Date(startOf.get(m.cricsheet_id)! - gone + 5.5 * 36e5).toISOString().slice(0, 10) })))}$j$::jsonb)`);
        done.push(...week); season.matches += week.length;
        const want = book(done), table = (await bots[1].must(G, "leaderboard")).rows as { participant_id: string; points: number; out: boolean }[];
        season.checked++;
        for (const r of table) if (want.get(by(r.participant_id).code) !== r.points) { season.wrong++; console.log("TABLE", season.weeks, by(r.participant_id).code, want.get(by(r.participant_id).code), r.points);
            const app = new Map(psql("-c", `select match_id || '-' || player_id, points from _scored where game_id = ${G} and participant_id = '${r.participant_id}'`).split("\n").filter(Boolean).map((l) => l.split("|") as [string, string]));
            for (const m of done.filter((x) => !x.abandoned)) for (const [id, pts] of truth.get(m.cricsheet_id)!) { const mineToo = ownerAt(id, startOf.get(m.cricsheet_id)!)?.id[G] === r.participant_id, k = `${matchId(m)}-${id}`;
              if (mineToo !== app.has(k)) console.log("  ONLY IN", mineToo ? "OURS" : "THE APP", m.cricsheet_id, m.date, m.abandoned, all.get(id)!.name, pts, JSON.stringify(own.filter((o) => o.id === id).map((o) => [o.b.code, o.from, o.to])), startOf.get(m.cricsheet_id), psql("-c", `select participant_id, acquired_via, extract(epoch from valid_from), extract(epoch from valid_to) from ownerships where game_id = ${G} and player_id = ${id}`)); } }
        season.table = table.map((r) => ({ code: by(r.participant_id).code, points: r.points, out: r.out }));
      }
    }
    check(season.wrong === 0, `the table was right for every team after each of ${season.checked} weeks (${season.matches} matches)`);
    tell(`Season over. ${season.table.filter((r) => !r.out)[0].code} wins with ${season.table[0].points} points.`);
    await chat(admin, `What a season! ${season.table[0].code} wins.`);
  }

  const h = JSON.parse(psql("-c", "select health_check()"));
  check(h.purse_mismatches === 0 && h.squads_over_max === 0 && h.overseas_over_max === 0 && h.owned_in_sets === 0, "at the end every purse adds up and no squad is too big");
  check(surprises.size === 0, `no surprises${surprises.size ? `: ${[...surprises].map(([k, n]) => `${n}x ${k}`).join("; ")}` : ""}`);
  say(); story.forEach((s) => say(`- ${s}`));
  console.log("REPORT " + JSON.stringify({ kept: Object.fromEntries(Object.entries(kept).map(([c, l]) => [c, l.length])), styles: Object.fromEntries(bots.map((b) => [b.code, chars.get(b)!.style])), early: early.code, late: late.code, up, unsold, back, minutes, rtm, sales, afterAuction, end: sizes(), purses: Object.fromEntries(bots.map((b) => [b.code, purse(b)])), offers, deals, refused: Object.fromEntries(refused), season, heard }));
  finished = true;
} finally {
  phones.forEach((p) => p.close());
  psql("-c", "delete from auth.users where email like '%@bots.ipl2027.test'");
  psql("-f", "scripts/stress/cleanup.sql"); // the empty "Stress test" that the setup makes too
  if (!finished) say("**The game stopped halfway.**");
}
const { finish } = await import("./bots.ts");
finish();

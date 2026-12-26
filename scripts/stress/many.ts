// Several auctions at the same time, ten bots in each, all bidding like people in a bidding war. Then: how fast a chat
// message, a trade offer and an injury request reach the other phone. Staging only, by hand (Actions > Stress test).
import { type Bot, check, dbTime, finish, type Lot, Phone, psql, rand, say, show, signIn, sleep, stat, step } from "./bots.ts";

const first = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { stress: number; bots: number };
let phones: Phone[] = [];
const list = (a: number[]) => show(a).replaceAll(" | ", ", ");
try {
  // Eight games: the two from the usual setup and six more, all with the same ten bots.
  const more = psql("-c", `do $$ declare g int; c text; i int := 0; begin
      perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), true);
      foreach c in array array['yellow','blue','violet','green','orange','yellow'] loop
        i := i + 1; g := owner_create_game('Load test ' || i, c);
        update participants p set user_id = u.id, display_name = 'Bot ' || p.franchise_code, is_admin = p.franchise_code = 'CSK'
        from auth.users u where p.game_id = g and u.email = lower(p.franchise_code) || '@bots.ipl2027.test';
      end loop; end $$`, "-c", "select id from games where name like 'Load test %' order by id").split("\n").map(Number);
  const games = [first.stress, first.bots, ...more];
  const bots = await signIn(games), host = bots[0];
  for (const g of games) await host.must(g, "admin_open_room", { p_room: "marquee" });
  const plain: number[] = []; for (let i = 0; i < 10; i++) plain.push((await host.rpc(games[0], "rulebook")).ms);

  // After the auction: messages, trades and injuries, measured until the other person can read it.
  const g = more[5], [a, b] = [bots[1], bots[2]], free = psql("-c", "select id from players where not is_overseas order by id limit 60").split("\n").map(Number);
  const done: Lot = await host.must(g, "host_start_lot"); await host.must(g, "host_hammer"); console.log(done.status);
  await host.must(g, "admin_finish_auction");
  await host.must(g, "admin_load_squads", { p: { teams: Object.fromEntries([a, b].map((x, i) => [x.code, { players: free.slice(i * 18, i * 18 + 18).map((player_id) => ({ player_id, price_lakh: 50 })) }])) } });
  const T = b.id[g];
  console.log("TEAM", psql("-c", `do $$ declare u uuid; begin select user_id into u from participants where id = '${T}';
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, false); end $$`, "-c", "set role authenticated",
    "-c", `select auth.uid(), _may_listen('team:${T}') team, _may_listen('auction:${g}') auction`,
    "-c", `select set_config('realtime.topic', 'team:${T}', false)`, "-c", "select realtime.topic(), _may_listen((select realtime.topic()))", "-c", "reset role",
    "-c", "select policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname = 'realtime'",
    "-c", "select proname, proowner::regrole, prosecdef, provolatile from pg_proc where proname in ('_may_listen', 'topic')"));
  const [pb, ph] = [await Phone.open(b, g, undefined, b.id[g]), await Phone.open(host, g)]; phones = [pb, ph];
  await sleep(1500);
  say("## From one phone to the other, loading included"); say(); say("| | typical | slowest 5% | worst | Arrived |"); say("|---|---|---|---|---|");
  const time = async (what: string, phone: Phone, act: (i: number) => Promise<unknown>, there: (i: number) => Promise<boolean>, undo?: () => Promise<unknown>) => {
    const all: number[] = [];
    for (let i = 1; i <= 8; i++) {
      phone.room.length = 0;
      const t = performance.now(); await act(i);
      while (!phone.room.length && performance.now() - t < 5000) await sleep(5);
      if (phone.room.length && (await there(i))) all.push(performance.now() - t);
      await undo?.(); await sleep(600);
    }
    say(`| ${what} | ${all.length ? show(all) : "- | - | -"} | ${all.length} of 8 |`);
    check(all.length === 8, `${what}: always arrived`);
  };
  const has = async (x: Bot, fn: string, args: object, text: string) => JSON.stringify(await x.must(g, fn, args)).includes(text);
  let id = 0;
  await time("Message to the whole game", ph, (i) => a.must(g, "send_chat", { p_body: `Hello all ${i}!` }), (i) => has(host, "chat_feed", { p_room: "main" }, `Hello all ${i}!`));
  await time("Private message", pb, (i) => a.must(g, "team_send", { p_to: b.id[g], p_body: `Hello you ${i}!` }), (i) => has(b, "team_chat", { p_with: a.id[g] }, `Hello you ${i}!`));
  await time("Trade offer", pb, async () => (id = await a.must(g, "trade_offer", { p_to: b.id[g], p_give: [free[0]], p_get: [free[18]] })), () => has(b, "trades_view", {}, `"id":${id},`), () => b.must(g, "trade_answer", { p_id: id, p_accept: false }));
  await time("Injury request to the admin", ph, async () => (id = await a.must(g, "replacement_ask", { p_out: free[1], p_in: free[40] })), () => has(host, "replacements_view", {}, `"id":${id},`), () => host.must(g, "admin_decide_replacement", { p_id: id, p_approve: false }));
  check(!(await a.rpc(g, "team_chat", { p_with: a.id[g] })).data?.length && !JSON.stringify((await host.rpc(g, "team_chat", { p_with: b.id[g] })).data ?? "").includes("Hello you"), "a third team, even the admin, can't read the private messages");
  say();
  phones.forEach((p) => p.close()); phones = [];

  say("# Several auctions at the same time"); say();
  say(`The plainest possible call takes ${stat(plain).mid} ms from GitHub's machine in the US; times include that. In every auction 10 teams react to every price for 45 seconds.`); say();
  say("| Auctions | Live phones | Bids a second | Messages to phones a second | Answer to a bid: typical, slowest 5%, worst | Price on the phones: typical, slowest 5%, worst | Reading the screen again: typical, slowest 5%, worst | Prices missed | Errors |"); say("|---|---|---|---|---|---|---|---|---|");
  const work: string[] = [];
  for (const n of [1, 2, 4, 5, 6, 7]) {
    const now = games.slice(0, n), current = new Map<number, Lot>(), sent = new Map<string, number>();
    const at = new Map<Phone, number>(), ms: number[] = [], strange = new Map<string, number>();
    let bids = 0, on = true;
    const looks: number[] = [];
    // Like the app: a moment after every price, each phone reads the whole auction screen again.
    const reader = (g: number, b: Bot) => { let soon: NodeJS.Timeout | undefined; return () => { clearTimeout(soon); soon = setTimeout(async () => { if (!on) return; const r = await b.rpc(g, "room_state"); looks.push(r.ms); if (r.error) odd(`screen: ${r.error.message}`); }, 120); }; };
    const hear = (g: number) => (l: Lot) => { const c = current.get(g); if (!c || l.id !== c.id || l.version > c.version) current.set(g, l); };
    for (const g of now) {
      const got = await Promise.all(bots.map((b) => { const read = reader(g, b), put = hear(g); return Phone.open(b, g, (l) => { put(l); read(); }); }));
      got.forEach((p) => at.set(p, g)); phones.push(...got); await sleep(500);
      current.set(g, await host.must(g, "host_start_lot"));
    }
    const before = { bid: dbTime("place_bid"), screen: dbTime("room_state") };
    const odd = (m: string) => strange.set(m, (strange.get(m) ?? 0) + 1);
    const t0 = performance.now(), heardBefore = phones.reduce((a, p) => a + p.seen.size, 0);
    const people = now.flatMap((g) => bots.map(async (b) => {
      while (on) {
        await sleep(250 + rand(1000));
        const l = current.get(g)!;
        if (!on || l.status !== "live" || l.leader_id === b.id[g]) continue;
        const t = performance.now(), r = await b.rpc(g, "place_bid", { p_lot_id: l.id, p_amount_lakh: step(l) });
        ms.push(r.ms);
        if (!r.error) { bids++; sent.set(`${g}/${r.data.id}:${r.data.version}`, t); }
        else if (!/bid_too_low|already_leading|lot_not_open|not_enough|purse|squad|overseas|max/.test(r.error.message)) odd(r.error.message);
      }
    }));
    const hosts = now.map(async (g) => {
      for (let i = 0; i < 4; i++) {
        await sleep(11_000);
        const h = await host.rpc(g, "host_hammer"); if (h.error) { odd(`hammer: ${h.error.message}`); continue; }
        if (h.data.status === "rtm_offer") await bots.find((b: Bot) => b.id[g] === h.data.rtm_holder_id)!.rpc(g, "rtm_respond", { p_use: false });
        if (i < 3) { const s = await host.rpc(g, "host_start_lot"); if (s.error) odd(`start: ${s.error.message}`); else current.set(g, s.data); }
      }
    });
    await Promise.all(hosts); on = false; await Promise.all(people);
    const secs = (performance.now() - t0) / 1000;
    await sleep(3000);
    const delays: number[] = []; let missed = 0;
    for (const p of phones) for (const [k, t] of sent) { const [g, v] = k.split("/"); if (Number(g) !== at.get(p)) continue; const x = p.seen.get(v); if (x) delays.push(x - t); else missed++; }
    const heard = phones.reduce((a, p) => a + p.seen.size, 0) - heardBefore, errors = [...strange.values()].reduce((a, b) => a + b, 0);
    say(`| ${n} | ${phones.length} | ${(bids / secs).toFixed(1)} | ${Math.round(heard / secs)} | ${list(ms)} | ${list(delays)} | ${list(looks)} | ${missed} of ${missed + delays.length} | ${errors} |`);
    for (const [k, f] of [["bid", "place_bid"], ["screen", "room_state"]] as const) { const x = before[k], y = dbTime(f); if (x && y && y.c > x.c) work.push(`${n} at once, ${k}: ${((y.t - x.t) / (y.c - x.c)).toFixed(1)} ms inside the database, ${((y.c - x.c) / secs).toFixed(0)} a second`); }
    if (errors) say(`<!-- -->\n${[...strange].map(([k, c]) => `${c}x ${k}`).join("; ")}\n`);
    if (n <= 2) check(errors === 0 && missed === 0, `${n} at once: nothing missed, no errors`);
    phones.forEach((p) => p.close()); phones = [];
    const calm = performance.now(); let last = Infinity;
    while (last > 2 * stat(plain).mid && performance.now() - calm < 180_000) last = (await host.rpc(games[0], "rulebook")).ms;
    if (performance.now() - calm > 3000) work.push(`${n} at once: normal again ${Math.round((performance.now() - calm) / 1000)} s after everyone stopped`);
    await sleep(5000);
    if (errors > 50) break; // the limit is found
  }
  say();
  work.forEach((w) => say(`- ${w}`)); say();
} finally {
  phones.forEach((p) => p.close());
  psql("-c", "delete from auth.users where email like '%@bots.ipl2027.test'");
  psql("-f", "scripts/stress/cleanup.sql");
}
finish();

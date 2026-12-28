// Several auctions at the same time, ten bots in each, all bidding like people in a bidding war. Then: how fast a chat
// message, a trade offer and an injury request reach the other phone. Staging only, by hand (Actions > Stress test).
import { type Bot, check, dbTime, finish, type Lot, Phone, psql, rand, say, show, signIn, sleep, stat, step } from "./bots.ts";

const first = JSON.parse(psql("-f", "scripts/stress/setup.sql").split("\n").at(-1)!) as { stress: number; bots: number };
let phones: Phone[] = [];
const list = (a: number[]) => show(a).replaceAll(" | ", ", ");
try {
  // Nine games: the two from the usual setup and seven more, all with the same ten bots.
  const more = psql("-c", `do $$ declare g int; c text; i int := 0; begin
      perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), true);
      foreach c in array array['yellow','blue','violet','green','orange','yellow','blue'] loop
        i := i + 1; g := owner_create_game('Load test ' || i, c); update games set made_by = 'test' where id = g;
        update participants p set user_id = u.id, display_name = 'Bot ' || p.franchise_code, is_admin = p.franchise_code = 'CSK'
        from auth.users u where p.game_id = g and u.email = lower(p.franchise_code) || '@bots.ipl2027.test';
      end loop; end $$`, "-c", "select id from games where name like 'Load test %' order by id").split("\n").map(Number);
  const games = [first.stress, first.bots, ...more];
  const bots = await signIn(games), host = bots[0];
  for (const g of games) await host.must(g, "admin_open_room", { p_room: "marquee" });
  const plain: number[] = []; for (let i = 0; i < 10; i++) plain.push((await host.rpc(games[0], "rulebook")).ms);

  // After the auction: messages, trades and injuries, measured until the other person can read it.
  const g = more[6], [a, b] = [bots[1], bots[2]], free = psql("-c", "select id from players where not is_overseas order by id limit 60").split("\n").map(Number);
  await host.must(g, "host_start_lot"); await host.must(g, "host_hammer");
  await host.must(g, "admin_finish_auction");
  await host.must(g, "admin_load_squads", { p: { teams: Object.fromEntries([a, b].map((x, i) => [x.code, { players: free.slice(i * 18, i * 18 + 18).map((player_id) => ({ player_id, price_lakh: 50 })) }])) } });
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
  for (const [n, rereads] of [[1, false], [2, false], [4, false], [6, false], [8, false], [8, true]] as const) {
    const now = games.slice(0, n), current = new Map<number, Lot>(), sent = new Map<string, number>();
    const at = new Map<Phone, number>(), ms: number[] = [], strange = new Map<string, number>();
    let bids = 0, on = true;
    const odd = (m: string) => strange.set(m, (strange.get(m) ?? 0) + 1);
    const looks: number[] = [];
    // Like the app: a bid's own message is enough. Anything else, like a sale, and the phone reads the whole screen again.
    // `rereads` does what the app did until 27 December: read it again after every bid.
    const reader = (g: number, b: Bot) => {
      let soon: NodeJS.Timeout | undefined, shown: Lot | undefined;
      return (l: Lot) => {
        const plain = shown?.id === l.id && shown.status === "live" && l.status === "live"; shown = l;
        if (plain && !rereads) return;
        clearTimeout(soon);
        soon = setTimeout(async () => { if (!on) return; const r = await b.rpc(g, "room_state"); looks.push(r.ms); if (r.error) odd(`screen: ${r.error.message}`); }, 120);
      };
    };
    const hear = (g: number) => (l: Lot) => { const c = current.get(g); if (!c || l.id !== c.id || l.version > c.version) current.set(g, l); };
    for (const g of now) {
      const got = await Promise.all(bots.map((b) => { const read = reader(g, b), put = hear(g); return Phone.open(b, g, (l) => { put(l); read(l); }); }));
      got.forEach((p) => at.set(p, g)); phones.push(...got); await sleep(500);
      // The level before may have ended with a player still up.
      for (let i = 0; i < 4 && psql("-c", `select count(*) from lots where game_id = ${g} and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')`) !== "0"; i++) await host.rpc(g, "admin_undo_last");
      current.set(g, await host.must(g, "host_start_lot"));
    }
    const before = { bid: dbTime("place_bid"), screen: dbTime("room_state") };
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
    say(`| ${n}${rereads ? ", if phones read the screen after every bid" : ""} | ${phones.length} | ${(bids / secs).toFixed(1)} | ${Math.round(heard / secs)} | ${list(ms)} | ${list(delays)} | ${list(looks)} | ${missed} of ${missed + delays.length} | ${errors} |`);
    for (const [k, f] of [["bid", "place_bid"], ["screen", "room_state"]] as const) { const x = before[k], y = dbTime(f); if (x && y && y.c > x.c) work.push(`${n}${rereads ? " with re-reading" : ""} at once, ${k}: ${((y.t - x.t) / (y.c - x.c)).toFixed(1)} ms inside the database, ${((y.c - x.c) / secs).toFixed(0)} a second`); }
    if (errors) say(`<!-- -->\n${[...strange].map(([k, c]) => `${c}x ${k}`).join("; ")}\n`);
    if (n <= 4) check(errors === 0 && missed === 0, `${n} at once: nothing missed, no errors`);
    phones.forEach((p) => p.close()); phones = [];
    const calm = performance.now(); let last = Infinity;
    while (last > 2 * stat(plain).mid && performance.now() - calm < 120_000) last = (await host.rpc(games[0], "rulebook")).ms;
    if (performance.now() - calm > 3000) work.push(`${n}${rereads ? " with re-reading" : ""} at once: normal again ${Math.round((performance.now() - calm) / 1000)} s after everyone stopped`);
    await sleep(5000);
  }
  say();
  work.forEach((w) => say(`- ${w}`)); say();
} finally {
  phones.forEach((p) => p.close());
  psql("-c", "delete from auth.users where email like '%@bots.ipl2027.test'");
  psql("-f", "scripts/stress/cleanup.sql");
}
finish();

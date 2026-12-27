import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
});
afterEach(async () => {
  await g.close();
});

describe("player data", () => {
  it("has the 249 official IPL 2027 squad players, 31 of them marquee", async () => {
    const [r] = await g.q(`select count(*)::int n, count(*) filter (where is_marquee)::int m from players`);
    expect(r).toEqual({ n: 249, m: 31 });
  });

  it("starts every team at 120 Cr", async () => {
    const rows = await g.q(`select purse_lakh from participants`);
    expect(rows.every((r) => r.purse_lakh === 12000)).toBe(true);
  });
});

describe("retentions (league rulebook)", () => {
  it.each([
    [1, 0, 102],
    [2, 0, 88],
    [3, 0, 77],
    [4, 0, 59],
    [5, 0, 45],
    [5, 1, 41],
    [5, 2, 37],
    [0, 2, 112],
  ])("%i capped + %i uncapped leaves %i Cr", async (capped, uncapped, purseCr) => {
    const [r] = await g.q(`select retention_cost_lakh($1, $2) c`, [capped, uncapped]);
    expect(12000 - r.c).toBe(purseCr * 100);
  });

  it("charges capped retentions in order 18, 14, 11, 18, 14 and uncapped at 4", async () => {
    const names = ["Jasprit Bumrah", "Rohit Sharma", "Tilak Varma", "Arshdeep Singh", "Naman Dhir", "Raj Bawa"];
    const ids = await Promise.all(names.map((n) => g.playerId(n)));
    const total = await g.as("CSK", `select admin_record_retentions($1, $2)`, [g.pid("MI"), ids]);
    expect(total).toBe(7900);
    expect(await g.purse("MI")).toBe(4100);
    const prices = await g.q(
      `select p.name, o.price_lakh from ownerships o join players p on p.id = o.player_id
       where o.participant_id = $1 order by o.id`,
      [g.pid("MI")],
    );
    expect(prices.map((r) => r.price_lakh)).toEqual([1800, 1400, 1100, 1800, 1400, 400]);
  });

  it.each([
    [0, 6],
    [3, 3],
    [6, 0],
  ])("turns unused retention slots into RTM cards: %i retained -> %i cards", async (n, cards) => {
    const names = ["Jasprit Bumrah", "Rohit Sharma", "Tilak Varma", "Arshdeep Singh", "Naman Dhir", "Raj Bawa"].slice(0, n);
    const ids = await Promise.all(names.map((x) => g.playerId(x)));
    await g.as("CSK", `select admin_record_retentions($1, $2)`, [g.pid("MI"), ids]);
    const [mi] = await g.q(`select rtm_cards from participants where id = $1`, [g.pid("MI")]);
    expect(mi.rtm_cards).toBe(cards);
  });

  it("rejects players from another franchise and more than 5 capped", async () => {
    const other = await g.playerId("Virat Kohli");
    expect(await g.err("CSK", `select admin_record_retentions($1, $2)`, [g.pid("MI"), [other]])).toBe("not_from_own_franchise");
    const capped = await g.q(`select id from players where ipl_team = 'MI' and is_capped order by id limit 6`);
    expect(await g.err("CSK", `select admin_record_retentions($1, $2)`, [g.pid("MI"), capped.map((r) => r.id)])).toBe(
      "too_many_capped",
    );
  });

  it("is admin-only", async () => {
    expect(await g.err("MI", `select admin_record_retentions($1, '{}')`, [g.pid("MI")])).toBe("admin_only");
  });
});

describe("auction pool and sets", () => {
  it("excludes marquee and owned players", async () => {
    const before = (await g.q(`select count(*)::int n from auction_pool where game_id = 1`))[0].n;
    expect(before).toBe(249 - 31);
    const kohli = await g.playerId("Virat Kohli");
    await g.as("CSK", `select admin_assign_player($1, $2, 1800, 'retained')`, [kohli, g.pid("RCB")]);
    const after = (await g.q(`select count(*)::int n from auction_pool where game_id = 1`))[0].n;
    expect(after).toBe(before - 1);
  });

  it("splits the pool into random sets of the chosen size, reproducible with a seed", async () => {
    const n = await g.as("CSK", `select admin_build_sets(20, 'seed-1')`);
    expect(n).toBe(218);
    const sets = await g.q(`select s.ordinal, count(l.id)::int c from auction_sets s join lots l on l.set_id = s.id group by 1 order by 1`);
    expect(sets).toHaveLength(11);
    expect(sets.slice(0, 10).every((s) => s.c === 20)).toBe(true);
    expect(sets[10].c).toBe(18);
    const order1 = (await g.q(`select player_id from lots order by set_id, ordinal`)).map((r) => r.player_id);
    await g.as("CSK", `select admin_build_sets(20, 'seed-1')`);
    const order2 = (await g.q(`select l.player_id from lots l join auction_sets s on s.id = l.set_id order by s.ordinal, l.ordinal`)).map(
      (r) => r.player_id,
    );
    expect(order2).toEqual(order1);
  });

  it("gives capped players a 2 Cr base and uncapped 30 lakh", async () => {
    await g.as("CSK", `select admin_build_sets(50)`);
    const rows = await g.q(`select distinct p.is_capped, l.base_lakh from lots l join players p on p.id = l.player_id`);
    expect(rows.sort((a, b) => a.base_lakh - b.base_lakh)).toEqual([
      { is_capped: false, base_lakh: 30 },
      { is_capped: true, base_lakh: 200 },
    ]);
  });

  it("starts lots in set order and refuses to rebuild once started", async () => {
    await g.as("CSK", `select admin_build_sets(10, 's')`);
    const [first] = await g.q(`select l.id from lots l join auction_sets s on s.id = l.set_id order by s.ordinal, l.ordinal limit 1`);
    const started = await g.as("CSK", `select host_start_lot()`);
    expect(started.id).toBe(first.id);
    expect(await g.err("CSK", `select admin_build_sets(10)`)).toBe("auction_already_started");
  });

  it("puts unsold players into an accelerated round", async () => {
    await g.as("CSK", `select admin_build_sets(5, 's')`);
    await g.as("CSK", `select host_start_lot()`);
    await g.as("CSK", `select host_hammer()`); // no bids: unsold
    const n = await g.as("CSK", `select admin_add_unsold_set()`);
    expect(n).toBe(1);
  });
});

describe("logins", () => {
  it("does not let an unconfirmed email claim a franchise until it is confirmed", async () => {
    await g.q(`update participants set email = 'owner@example.com', user_id = null where franchise_code = 'SRH'`);
    const [u] = await g.q(`insert into auth.users (email, email_confirmed_at) values ('owner@example.com', null) returning id`);
    const linked = () => g.q(`select user_id from participants where franchise_code = 'SRH'`).then((r) => r[0].user_id);
    expect(await linked()).toBeNull();
    await g.q(`update auth.users set email_confirmed_at = now() where id = $1`, [u.id]);
    expect(await linked()).toBe(u.id);
  });

  it("moves the franchise to the new login when the admin corrects the email", async () => {
    const [u] = await g.q(`insert into auth.users (email) values ('right@example.com') returning id`);
    await g.as("CSK", `select admin_upsert_participant('SRH', 'SRH owner', 'Right@example.com')`);
    const [p] = await g.q(`select user_id, email from participants where franchise_code = 'SRH'`);
    expect(p).toEqual({ user_id: u.id, email: "right@example.com" });
    // Saving again without changing the email keeps the login linked.
    await g.as("CSK", `select admin_upsert_participant('SRH', 'New name', 'right@example.com')`);
    expect((await g.q(`select user_id from participants where franchise_code = 'SRH'`))[0].user_id).toBe(u.id);
  });

  it("links a new login to the participant with the same email", async () => {
    await g.q(`update participants set email = 'owner@example.com', user_id = null where franchise_code = 'SRH'`);
    const [u] = await g.q(`insert into auth.users (email) values ('Owner@Example.com') returning id`);
    const [p] = await g.q(`select user_id from participants where franchise_code = 'SRH'`);
    expect(p.user_id).toBe(u.id);
  });
});

describe("Supabase API compatibility", () => {
  it("has no UPDATE or DELETE without a WHERE clause, which Supabase's API refuses to run", async () => {
    const fns = await g.q(`select proname, prosrc from pg_proc where pronamespace = 'public'::regnamespace`);
    const bad = fns.flatMap((f) =>
      f.prosrc
        .replace(/--.*$/gm, "")
        .split(/;|\bthen\s*\n|\bloop\s*\n|\belse\s*\n|\bbegin\s*\n/i)
        .map((x: string) => x.trim().replace(/\s+/g, " "))
        .filter((x: string) => /^(update|delete from)\b/i.test(x) && !/\bwhere\b/i.test(x))
        .map((x: string) => `${f.proname}: ${x}`),
    );
    expect(bad).toEqual([]);
  });
});

describe("everyone keeps their own players", () => {
  const of = async (t: string, n: number, capped = true) => (await g.q(`select id from players where ipl_team = $1 and is_capped = $2 order by id limit $3`, [t, capped, n])).map((r) => r.id as number);
  const keep = (t: Team, ids: number[]) => g.err(t, `select keep_players($1)`, [ids]);
  it("at the fixed prices, until the first player is up, and never another team's", async () => {
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    const rr = await of("RR", 2), gt = await of("GT", 1);
    expect(await keep("RR", rr)).toBeNull();
    expect(await g.purse("RR")).toBe(12000 - 1800 - 1400);
    expect(await keep("RR", [...rr].reverse())).toBeNull(); // changed his mind
    expect(await keep("RR", gt)).toBe("not_from_own_franchise");
    expect(await keep("RR", [...await of("RR", 7), ...await of("RR", 7, false)])).toBe("too_many_retentions");
    expect(await g.err("RR", `select admin_record_retentions($1, $2)`, [g.pid("GT"), gt])).toBe("admin_only");
    expect((await g.q(`select participant_id from ownerships where valid_to is null`)).map((r) => r.participant_id)).toEqual([g.pid("RR"), g.pid("RR")]);
    await g.as("CSK", `select admin_make_sets(3)`);
    await g.as("CSK", `select admin_open_room('main')`);
    await g.as("CSK", `select host_start_lot()`);
    expect(await keep("RR", [])).toMatch(/lot_in_progress|retentions_locked/);
    await g.as("CSK", `select host_hammer()`);
    expect(await keep("RR", [])).toBe("retentions_locked");
  });
});

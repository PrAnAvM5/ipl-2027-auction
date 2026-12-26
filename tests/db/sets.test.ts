import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update auction_state set open_room = null where game_id = 1`);
});
afterEach(async () => { await g.close(); });
const view = (t: Team = "KKR") => g.as<any>(t, `select sets_view()`);
const main = async () => (await view()).sets.filter((s: any) => s.room === "main");
const names = (sets: any[]) => sets.map((s) => s.players.map((p: any) => p.name));
const make = (n: number, t: Team = "CSK") => g.as<number>(t, `select admin_make_sets($1)`, [n]);
const open = (room: string | null) => g.as("CSK", `select admin_open_room($1)`, [room]);
const load = (teams: object) => g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams })]);

describe("auction sets", () => {
  it("shows everyone the marquee players first, before anything is set up", async () => {
    const v = await view();
    expect(v).toMatchObject({ can_plan: true, pool: 218 });
    expect(v.sets).toHaveLength(1);
    expect(v.sets[0].players).toHaveLength(31);
  });

  it("deals everyone else into as many equal sets as the admin wants, at random", async () => {
    expect(await make(5)).toBe(218);
    const first = await main();
    expect(first.map((s: any) => [s.name, s.players.length])).toEqual([["Set 1", 44], ["Set 2", 44], ["Set 3", 44], ["Set 4", 43], ["Set 5", 43]]);
    const all = names(first).flat();
    expect(new Set(all).size).toBe(218);
    expect(names([(await view()).sets[0]])[0].some((n: string) => all.includes(n))).toBe(false); // no marquee player twice
    await make(5);
    expect(names(await main())).not.toEqual(names(first));
    await make(12);
    expect(await main()).toHaveLength(12);
  });

  it("is played exactly as shown", async () => {
    await make(3);
    const shown = names(await main());
    await open("main");
    expect(names(await main())).toEqual(shown);
    const order: string[] = [];
    for (let i = 0; i < 4; i++) {
      const lot = await g.as<any>("CSK", `select host_start_lot()`);
      order.push((await g.q(`select name from players where id = $1`, [lot.player_id]))[0].name);
      await g.as("CSK", `select host_hammer()`);
    }
    expect(order).toEqual(shown[0].slice(0, 4));
    expect((await main())[0].players.slice(0, 5).map((p: any) => p.status)).toEqual(["unsold", "unsold", "unsold", "unsold", "queued"]);
  });

  it("can't change once the first player is up, and can again after clearing", async () => {
    await make(4);
    await open("main");
    await make(6); // open, but nobody up yet
    const lot = await g.as<any>("CSK", `select host_start_lot()`);
    expect(await g.err("CSK", `select admin_make_sets(5)`)).toBe("auction_already_started");
    expect((await view()).can_plan).toBe(false);
    await g.as("KKR", `select place_bid($1, 1000)`, [lot.id]);
    await g.as("CSK", `select host_hammer()`);
    expect((await main())[0].players[0]).toMatchObject({ status: "sold", sold_to: g.pid("KKR"), sold_lakh: 1000 });
    await open(null);
    expect(await g.err("CSK", `select admin_make_sets(5)`)).toBe("auction_already_started");
    await g.as("CSK", `select admin_clear_auction('YES')`);
    await make(2);
    expect(await main()).toHaveLength(2);
  });

  it("follows retentions and the marquee list, and leaves everyone else in place", async () => {
    await make(5);
    const before = names(await main());
    const [a, b] = [before[1][3], before[4][0]];
    await load({ GT: { players: [{ player_id: await g.playerId(a), price_lakh: 100, via: "marquee" }, { player_id: await g.playerId(b), price_lakh: 100, via: "marquee" }] } });
    expect(names(await main())).toEqual(before.map((s) => s.filter((n: string) => n !== a && n !== b)));
    await load({ GT: { players: [] } });
    expect(new Set(names(await main()).flat())).toEqual(new Set(before.flat())); // both are back
    const marquee = (await g.q(`select player_id from marquee_players where game_id = 1 order by 1`)).map((x) => x.player_id);
    const out = (await g.q(`select name from players where id = $1`, [marquee[0]]))[0].name;
    await g.as("CSK", `select admin_set_marquee($1)`, [marquee.slice(1)]);
    expect(names(await main()).flat()).toContain(out);
    expect(names(await main()).flat()).toHaveLength(219);
    expect((await view()).sets[0].players.map((p: any) => p.name)).not.toContain(out);
    await g.as("CSK", `select admin_set_marquee($1)`, [marquee]); // and back again
    expect((await view()).sets[0].players.map((p: any) => p.name)).toContain(out);
    expect(names(await main()).flat()).toHaveLength(218);
  });

  it("are there from the start in a new game: the marquee set and five main sets", async () => {
    const id = await g.as<number>("CSK", `select owner_create_game('Fresh', 'violet')`);
    const v = await g.as<any>("CSK", `select sets_view()`, [], id);
    expect(v.sets.map((s: any) => [s.name, s.players.length])).toEqual([["Marquee set", 31], ["Set 1", 44], ["Set 2", 44], ["Set 3", 44], ["Set 4", 43], ["Set 5", 43]]);
    expect(await g.as("CSK", `select _phase()`, [], id).catch(() => "private")).toBe("private");
    expect((await g.as<any>("CSK", `select room_state()`, [], id)).phase).toBe("setup");
    expect(await main()).toEqual([]); // the other games stay as they were
  });

  it("appear by themselves when a room is opened, for both rooms", async () => {
    await open("marquee");
    expect((await view()).sets.map((s: any) => s.name)).toEqual(["Marquee set", "Set 1", "Set 2", "Set 3", "Set 4", "Set 5"]);
  });

  it("lets the admin change the main sets while the marquee set is being played, then go straight on", async () => {
    await open("marquee");
    await g.as("CSK", `select host_start_lot()`);
    await make(3);
    expect(await main()).toHaveLength(3);
    expect(await g.err("CSK", `select admin_open_room('main')`)).toBe("lot_in_progress");
    await g.as("CSK", `select host_hammer()`);
    await open("main"); // with 30 marquee players still to come
    await g.as("CSK", `select host_start_lot()`);
    await g.as("CSK", `select host_hammer()`);
    await open("marquee"); // and back
    expect((await view()).sets[0].players.filter((p: any) => p.status === "queued")).toHaveLength(30);
  });

  it("never hold a player who has a team, also when squads are loaded halfway", async () => {
    await open("marquee");
    await g.as("CSK", `select host_start_lot()`);
    await g.as("CSK", `select host_hammer()`);
    const waiting = (await g.q(`select l.player_id id, p.ipl_team team, x.room from lots l join auction_sets x on x.id = l.set_id join players p on p.id = l.player_id where l.status = 'queued' and p.ipl_team = 'GT' and p.is_capped`));
    const picks = [waiting.find((w) => w.room === "marquee"), waiting.find((w) => w.room === "main")].filter(Boolean).map((w) => w!.id);
    await load({ GT: { players: picks.map((player_id) => ({ player_id, price_lakh: 100 })) } });
    expect(await g.q(`select 1 from lots where status = 'queued' and player_id = any ($1)`, [picks])).toEqual([]);
    expect((await g.q(`select health_check() h`))[0].h.owned_in_sets).toBe(0);
  });

  it("refuses strange numbers, other people, and an auction that was already held", async () => {
    for (const n of [0, -1, 21]) expect(await g.err("CSK", `select admin_make_sets($1)`, [n])).toBe("invalid_sets");
    expect(await g.err("KKR", `select admin_make_sets(5)`)).toBe("admin_only");
    await load({ GT: { players: [{ player_id: await g.playerId("Virat Kohli"), price_lakh: 100 }] } });
    expect(await g.err("CSK", `select admin_make_sets(5)`)).toBe("auction_over"); // it would close the trades
    expect(await view()).toMatchObject({ can_plan: false, sets: [] });
  });

  it("doesn't touch another game", async () => {
    await g.q(`insert into participants (game_id, franchise_code, display_name, user_id, is_admin) values (2, 'CSK', 'x', $1, true)`, [g.users.get("CSK")]);
    await make(5);
    const before = names(await main());
    await g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams: { CSK: { players: [{ player_id: await g.playerId(before[0][0]), price_lakh: 100 }] } } })], 2);
    expect(names(await main())).toEqual(before);
  });
});

it("everyone without a team is unsold once the auction is over, wherever it was held", async () => {
  const list = async () => (await g.as<any[]>("KKR", `select player_list()`)).reduce((n: any, p: any) => ({ ...n, [p.status]: (n[p.status] ?? 0) + 1 }), {});
  expect(await list()).toEqual({ marquee: 31, upcoming: 218 });
  await load({ GT: { players: [{ player_id: await g.playerId("Virat Kohli"), price_lakh: 100 }] } });
  expect(await list()).toEqual({ sold: 1, unsold: 248 });
});

describe("18 players after a trade", () => {
  const squad = async (t: Team, n: number, skip: number) => g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
    select id, $1, 0, 'auction' from players where not is_overseas order by id offset $2 limit $3 returning player_id`, [g.pid(t), skip, n]).then((r) => r.map((x) => x.player_id));
  it("lets nobody end below it, also a team that is already below", async () => {
    const [rcb, csk, gt] = [await squad("RCB", 17, 0), await squad("CSK", 25, 17), await squad("GT", 18, 42)];
    const offer = (from: Team, to: Team, give: number[], get: number[]) => g.err(from, `select trade_offer($1, $2, $3)`, [g.pid(to), give, get]);
    expect(await offer("RCB", "CSK", rcb.slice(0, 1), csk.slice(0, 1))).toBe("squad_short"); // still 17
    expect(await offer("RCB", "CSK", rcb.slice(0, 1), csk.slice(0, 2))).toBeNull(); // 18
    expect(await offer("RCB", "GT", rcb.slice(0, 1), gt.slice(0, 2))).toBe("squad_short"); // GT would have 17
    expect(await offer("CSK", "RCB", csk.slice(0, 8), rcb.slice(0, 1))).toBeNull(); // 25 - 8 + 1 = 18
    expect(await offer("CSK", "GT", csk.slice(0, 9), gt.slice(0, 1))).toBe("squad_short"); // 17
  });
  it("is checked again when the offer is accepted", async () => {
    const [csk, gt, rr] = [await squad("CSK", 19, 0), await squad("GT", 18, 19), await squad("RR", 18, 37)];
    const n = await g.as<number>("CSK", `select trade_offer($1, $2, $3)`, [g.pid("GT"), csk.slice(0, 2), gt.slice(0, 1)]);
    const m = await g.as<number>("CSK", `select trade_offer($1, $2, $3)`, [g.pid("RR"), csk.slice(2, 4), rr.slice(0, 1)]);
    await g.as("GT", `select trade_answer($1, true)`, [n]);
    expect(await g.err("RR", `select trade_answer($1, true)`, [m])).toBe("squad_short");
  });
});

it("a review is one per person, seen by them and the platform owner, and goes with the account", async () => {
  const save = `select save_review($1, $2)`;
  await g.as("KKR", save, [4, " Nice "]);
  await g.as("KKR", save, [5, "Even better"]);
  expect(await g.as("KKR", `select reviews()`)).toEqual({ mine: { stars: 5, body: "Even better" }, all: null });
  expect(await g.as("SRH", `select reviews()`)).toEqual({ mine: null, all: null });
  expect((await g.as("CSK", `select reviews()`)).all).toMatchObject([{ stars: 5, body: "Even better", email: "kkr@test" }]);
  for (const n of [0, 6, null]) expect(await g.err("KKR", save, [n, ""])).toBe("invalid_stars");
  expect(await g.err("KKR", `select * from app_reviews`)).toContain("permission denied");
  await g.as("KKR", `select delete_my_account('DELETE')`);
  expect(await g.q(`select 1 from app_reviews`)).toEqual([]);
});

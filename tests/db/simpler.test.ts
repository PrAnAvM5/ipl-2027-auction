import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
let id: number; // a new game, made by CSK, who has no team in it
const at = <T = any>(t: Team, sql: string, args: unknown[] = []) => g.as<T>(t, sql, args, id);
const err = (t: Team, sql: string, args: unknown[] = []) => g.err(t, sql, args, id);
const pid = async (code: string) => (await g.q(`select id from participants where game_id = $1 and franchise_code = $2`, [id, code]))[0].id as string;
const team = async (code: string) => (await at("CSK", `select admin_game()`)).teams.find((t: any) => t.code === code);
const P = (n: string) => g.playerId(n);
const load = async (teams: object, marquee?: number[]) => at("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams, marquee })]);
const purse = async (code: string) => (await g.q(`select purse_lakh, rtm_cards from participants where id = $1`, [await pid(code)]))[0];
/** Purses must always equal the starting money plus the ledger. */
const clean = async () => expect((await g.q(`select health_check() h`))[0].h.purse_mismatches).toBe(0);
beforeEach(async () => {
  g = await Game.create();
  id = await g.as("CSK", `select owner_create_game('Test', 'violet')`);
});
afterEach(async () => { await clean(); await g.close(); });

describe("a new game", () => {
  it("comes with every team, the marquee list, a rulebook and full RTM cards", async () => {
    const a = await at("CSK", `select admin_game()`);
    expect(a.teams).toHaveLength(10);
    expect(a.teams.every((t: any) => !t.taken && t.rtm_cards === 6)).toBe(true);
    expect(a.marquee).toHaveLength(31);
    const rules = await at<string>("CSK", `select rulebook()`);
    expect(rules).toContain("## Kill Switch");
    expect(rules).not.toContain("Eight teams");
    await at("CSK", `select admin_save_rulebook('Mine')`);
    expect(await at("CSK", `select rulebook()`)).toBe("Mine");
    await at("CSK", `select admin_save_rulebook('')`);
    expect(await at("CSK", `select rulebook()`)).toBe(rules);
  });

  it("shows only teams that somebody has or that own players", async () => {
    const seen = async () => (await at("CSK", `select room_state()`)).squads.map((s: any) => s.franchise_code);
    expect(await seen()).toEqual([]);
    await g.q(`update participants set user_id = $1 where id = $2`, [g.users.get("KKR"), await pid("GT")]);
    await load({ MI: { players: [{ player_id: await P("Rohit Sharma"), via: "retained" }] } });
    expect(await seen()).toEqual(["GT", "MI"]);
    expect((await at("CSK", `select leaderboard()`)).rows).toHaveLength(2);
    expect((await g.as("KKR", `select home()`)).games.find((x: any) => x.id === id).teams).toBe(2);
  });
});

describe("an admin without a team", () => {
  it("can chat, and can bid after taking a free team", async () => {
    await at("CSK", `select send_chat('hi', 'auction')`);
    expect(await at("CSK", `select chat_feed('auction')`)).toMatchObject([{ participant_id: null, body: "hi" }]);
    await at("CSK", `select admin_open_room('main')`);
    const lot = await at("CSK", `select host_start_lot()`);
    expect(await err("CSK", `select place_bid($1, $2)`, [lot.id, lot.base_lakh])).toBe("no_team");
    await at("CSK", `select admin_take_team($1)`, [await pid("CSK")]);
    await at("CSK", `select place_bid($1, $2)`, [lot.id, lot.base_lakh]);
    expect(await err("CSK", `select admin_take_team($1)`, [await pid("GT")])).toBe("already_in_game");
  });

  it("can't take a team someone has, and players can't take teams at all", async () => {
    await g.q(`update participants set user_id = $1 where id = $2`, [g.users.get("KKR"), await pid("GT")]);
    expect(await err("CSK", `select admin_take_team($1)`, [await pid("GT")])).toBe("team_taken");
    expect(await err("KKR", `select admin_take_team($1)`, [await pid("MI")])).toBe("admin_only");
  });
});

describe("retentions", () => {
  const keep = async (names: string[], prices: (number | null)[] | null = null) =>
    at("CSK", `select admin_record_retentions($1, $2, $3)`, [await pid("CSK"), await Promise.all(names.map(P)), prices]);

  it("can be changed as often as you like", async () => {
    expect(await keep(["Sanju Samson", "Shivam Dube"])).toBe(3200);
    expect(await purse("CSK")).toEqual({ purse_lakh: 8800, rtm_cards: 4 });
    expect(await keep(["Shivam Dube"], [1250])).toBe(1250);
    expect(await purse("CSK")).toEqual({ purse_lakh: 10750, rtm_cards: 5 });
    await keep([]);
    expect(await purse("CSK")).toEqual({ purse_lakh: 12000, rtm_cards: 6 });
    expect((await team("CSK")).retained).toBe(0);
  });

  it("leave everything as it was when the new list is refused", async () => {
    await keep(["Sanju Samson"]);
    expect(await err("CSK", `select admin_record_retentions($1, $2)`, [await pid("CSK"), [await P("Virat Kohli")]])).toBe("not_from_own_franchise");
    expect(await err("CSK", `select admin_record_retentions($1, $2, $3)`, [await pid("CSK"), [await P("Sanju Samson")], [12001]])).toBe("over_purse");
    expect(await purse("CSK")).toEqual({ purse_lakh: 10200, rtm_cards: 5 });
  });
});

describe("the squad file", () => {
  it("loads retentions with fixed prices and works out RTM cards", async () => {
    expect(await load({
      CSK: { players: [{ player_id: await P("Sanju Samson"), via: "retained" }, { player_id: await P("Shivam Dube"), via: "retained" }] },
      RCB: { players: [{ player_id: await P("Virat Kohli"), via: "retained", price_lakh: 2100 }, { player_id: await P("Ben Stokes"), price_lakh: 900 }] },
    })).toBe(4);
    expect(await purse("CSK")).toEqual({ purse_lakh: 12000 - 1800 - 1400, rtm_cards: 4 });
    expect(await purse("RCB")).toEqual({ purse_lakh: 9000, rtm_cards: 5 });
  });

  it("changes only the teams in it, and can move a player between two of them", async () => {
    const kohli = await P("Virat Kohli"), stokes = await P("Ben Stokes");
    await load({ RCB: { players: [{ player_id: kohli, price_lakh: 100 }] }, GT: { players: [{ player_id: stokes, price_lakh: 200 }] }, MI: { players: [{ player_id: await P("Rohit Sharma"), price_lakh: 300 }] } });
    await load({ RCB: { players: [{ player_id: stokes, price_lakh: 500 }] }, GT: { players: [{ player_id: kohli, price_lakh: 600 }] } });
    expect([(await purse("RCB")).purse_lakh, (await purse("GT")).purse_lakh, (await purse("MI")).purse_lakh]).toEqual([11500, 11400, 11700]);
  });

  it("refuses the whole file when any part is wrong", async () => {
    const kohli = await P("Virat Kohli"), rohit = await P("Rohit Sharma");
    await load({ MI: { players: [{ player_id: rohit, price_lakh: 300 }] } });
    const bad = async (teams: object) => err("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams })]);
    expect(await bad({ GT: { players: [{ player_id: kohli, price_lakh: 1 }] }, RCB: { players: [{ player_id: kohli, price_lakh: 1 }] } })).toBe("player_already_owned");
    expect(await bad({ GT: { players: [{ player_id: rohit, price_lakh: 1 }] } })).toBe("player_already_owned");
    expect(await bad({ GT: { players: [{ player_id: kohli, price_lakh: 12001 }] } })).toBe("over_purse");
    expect(await bad({ GT: { players: [{ player_id: kohli }] } })).toBe("invalid_row");
    expect(await bad({ GT: { players: [{ player_id: 99999, price_lakh: 1 }] } })).toBe("invalid_row");
    expect(await bad({ XYZ: { players: [] } })).toBe("no_such_team");
    const os = (await g.q(`select id from players where is_overseas limit 9`)).map((p) => ({ player_id: p.id, price_lakh: 10 }));
    expect(await bad({ GT: { players: os } })).toBe("squad_limits");
    expect(await err("CSK", `select admin_load_squads('[]')`)).toBe("no_rows");
    expect((await purse("GT")).purse_lakh).toBe(12000);
    expect(await g.err("DC", `select admin_load_squads('{"teams":{}}')`)).toBe("admin_only");
  });

  it("comes out the way it went in", async () => {
    await load({ CSK: { players: [{ player_id: await P("Sanju Samson"), via: "retained" }, { player_id: await P("Ben Stokes"), price_lakh: 925, via: "marquee" }] }, GT: { rtm: 2, players: [] } });
    const out = await at("CSK", `select admin_export()`);
    expect(out.teams).toEqual({ CSK: { rtm: 5, players: [
      { name: "Sanju Samson", price: 18, type: "retained", capped: true, overseas: false, role: expect.any(String), ipl_team: "CSK" },
      { name: "Ben Stokes", price: 9.25, type: "marquee", capped: true, overseas: true, role: expect.any(String), ipl_team: expect.any(String) },
    ] } });
    expect(out.marquee).toHaveLength(31);
    expect(await g.err("DC", `select admin_export()`)).toBe("admin_only");
  });

  it("keeps the auction in step when loaded halfway", async () => {
    await g.q(`update participants set user_id = $1 where id = $2`, [g.users.get("KKR"), await pid("GT")]);
    await at("CSK", `select admin_open_room('main')`);
    const lot = await at("CSK", `select host_start_lot()`);
    expect(await err("CSK", `select admin_load_squads('{"teams":{}}')`)).toBe("lot_in_progress");
    await at("KKR", `select place_bid($1, $2)`, [lot.id, lot.base_lakh]);
    await at("CSK", `select host_hammer()`);
    const [queued] = await g.q(`select player_id from lots where game_id = $1 and status = 'queued' limit 1`, [id]);
    await load({ GT: { players: [{ player_id: queued.player_id, price_lakh: 50 }] } });
    expect(await g.q(`select 1 from lots where game_id = $1 and player_id = $2`, [id, queued.player_id])).toHaveLength(0);
    expect((await g.lot(lot.id)).status).toBe("unsold"); // sold before, in nobody's squad now
    expect(await err("CSK", `select admin_undo_last()`)).toBe("nothing_to_undo");
    expect(await at("CSK", `select admin_add_unsold_set()`)).toBe(1);
  });
});

describe("clearing an auction", () => {
  const played = async () => {
    await g.q(`update participants set user_id = $1 where id = $2`, [g.users.get("KKR"), await pid("GT")]);
    await load({ GT: { players: [{ player_id: await P("Shubman Gill"), via: "retained", price_lakh: 1650 }] } });
    await at("CSK", `select admin_open_room('main')`);
    const lot = await at("CSK", `select host_start_lot()`);
    await at("KKR", `select place_bid($1, $2)`, [lot.id, lot.base_lakh]);
    await at("CSK", `select host_hammer()`);
  };

  it("needs the word, keeps retentions, and lets a fresh auction start", async () => {
    await played();
    for (const w of ["", "no", null]) expect(await err("CSK", `select admin_clear_auction($1)`, [w])).toBe("wrong_word");
    expect(await err("KKR", `select admin_clear_auction('yes')`)).toBe("admin_only");
    await at("CSK", `select admin_clear_auction(' yes ')`);
    expect(await purse("GT")).toEqual({ purse_lakh: 10350, rtm_cards: 5 });
    expect(await at("CSK", `select room_state()`)).toMatchObject({ phase: "setup", open_room: null, lot: null, undo: null, rooms: {} });
    await at("CSK", `select admin_open_room('main')`);
    expect((await at("CSK", `select room_state()`)).rooms.main).toEqual({ total: 217, left: 217 }); // all but Gill, who is retained
  });

  it("works while a player is up, and leaves other games alone", async () => {
    await g.startLotFor("Ben Stokes");
    await played();
    await at("CSK", `select host_start_lot()`);
    await at("CSK", `select admin_clear_auction('YES')`);
    expect((await g.as("CSK", `select room_state()`, [], 1)).lot.status).toBe("live");
  });

  it("can be undone, and redone", async () => {
    await played();
    const before = await at("CSK", `select admin_export()`);
    await at("CSK", `select admin_clear_auction('YES')`);
    expect((await team("GT")).players).toBe(1);
    await at("CSK", `select admin_restore_squads()`);
    expect((await at("CSK", `select admin_export()`)).teams).toEqual(before.teams);
    await at("CSK", `select admin_restore_squads()`);
    expect((await team("GT")).players).toBe(1);
  });
});

describe("rooms and stages without setup", () => {
  it("opens straight away, and moves on by itself", async () => {
    const phase = async () => (await at("CSK", `select room_state()`)).phase;
    expect(await phase()).toBe("setup");
    await at("CSK", `select admin_open_room('marquee')`);
    expect(await at("CSK", `select room_state()`)).toMatchObject({ phase: "auction", rooms: { marquee: { total: 31, left: 31 } } });
    await at("CSK", `select admin_open_room(null)`);
    expect(await phase()).toBe("setup"); // nothing sold
    await load({ GT: { players: [{ player_id: await P("Ben Stokes"), price_lakh: 100 }] } });
    expect(await phase()).toBe("season"); // held outside the app and loaded
    await at("CSK", `select admin_clear_auction('YES')`);
    await load({ GT: { players: [{ player_id: await P("Ben Stokes"), price_lakh: 100 }] } });
    expect(await phase()).toBe("season"); // held outside the app and loaded
  });

  it("leaves out players who were retained after the room was last opened", async () => {
    await at("CSK", `select admin_open_room('main')`);
    await at("CSK", `select admin_open_room(null)`);
    const [p] = await g.q(`select player_id from lots where game_id = $1 limit 1`, [id]);
    await load({ GT: { players: [{ player_id: p.player_id, via: "retained" }] } });
    await at("CSK", `select admin_open_room('main')`);
    expect(await g.q(`select 1 from lots where game_id = $1 and player_id = $2`, [id, p.player_id])).toHaveLength(0);
  });
});

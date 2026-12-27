import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

// Teams that can't play any more: put out by an admin, or by themselves when the first IPL match starts.
let g: Game;
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
});
afterEach(async () => {
  expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ purse_mismatches: 0, owned_in_sets: 0 });
  expect(await g.q(`select player_id from ownerships where valid_to is null group by game_id, player_id having count(*) > 1`)).toEqual([]);
  await g.close();
});
const ids = async (t: Team) => (await g.q(`select player_id from ownerships where participant_id = $1 and valid_to is null order by 1`, [g.pid(t)])).map((r) => r.player_id as number);
/** Indian players only, so the overseas limit stays out of the way. */
async function squads(sizes: Partial<Record<Team, number>>) {
  const pool = (await g.q(`select id from players where not is_overseas order by id`)).map((r) => r.id as number);
  const teams = Object.fromEntries(Object.entries(sizes).map(([t, n]) => [t, { players: pool.splice(0, n).map((player_id) => ({ player_id, price_lakh: 100 })) }]));
  await g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams })]);
  await g.q(`update auction_state set open_room = null where game_id = 1`);
}
const out = (by: Team, t: Team) => g.err(by, `select admin_disqualify($1)`, [g.pid(t)]);
const back = (by: Team, t: Team) => g.err(by, `select admin_undo_disqualify($1)`, [g.pid(t)]);
const fixture = (sql: string) => g.q(`insert into matches (match_no, home, away, starts_at) values (1, 'RCB', 'SRH', ${sql})`);
const room = (t: Team) => g.as(t, `select room_state()`);
const played = (points: Record<number, number>, no = "a") => g.q(`select _import_matches(jsonb_build_array(jsonb_build_object('cricsheet_id', $1::text, 'date', ((now() at time zone 'Asia/Kolkata')::date - 1)::text, 'teams', '["RCB","SRH"]'::jsonb, 'abandoned', false, 'players', $2::jsonb)))`,
  [no, JSON.stringify(Object.entries(points).map(([id, p]) => ({ player_id: Number(id), points: p })))]);

describe("an admin puts a team out", () => {
  it("frees its players for injuries at once, and closes every door for the team", async () => {
    await squads({ RR: 19, GT: 19, KKR: 18 });
    const star = (await ids("RR"))[0], hurt = (await ids("KKR"))[0];
    const offer = await g.as("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [star], [(await ids("GT"))[0]]]);
    expect(await out("KKR", "RR")).toBe("admin_only");
    expect(await out("SRH", "CSK")).toBe("owner_only"); // a co-admin can't remove the other admin
    expect(await out("SRH", "RR")).toBeNull();
    expect(await out("SRH", "RR")).toBe("already_changed");
    expect(await ids("RR")).toEqual([]);
    expect((await g.q(`select status from trades where id = $1`, [offer]))[0].status).toBe("ended");
    expect((await room("KKR")).out).toEqual([g.pid("RR")]);
    expect((await g.as<any[]>("KKR", `select player_list()`)).find((p) => p.id === star).status).toBe("unsold");
    expect(await g.err("GT", `select trade_offer($1, $2, $3, 0, 100)`, [g.pid("RR"), [(await ids("GT"))[0]], []])).toBe("team_out");
    expect(await g.err("RR", `select trade_offer($1, $2, $3, 100)`, [g.pid("GT"), [], [(await ids("GT"))[0]]])).toBe("team_out");
    const n = await g.as("KKR", `select replacement_ask($1, $2)`, [hurt, star]);
    await g.as("SRH", `select admin_decide_replacement($1, true)`, [n]);
    expect(await ids("KKR")).toContain(star);
    expect(await back("SRH", "RR")).toBe("player_taken"); // too late to take it back
  });

  it("can be undone exactly, before the season and during it", async () => {
    await squads({ RR: 18, GT: 18 });
    const before = await g.q(`select id, player_id, price_lakh, acquired_via, valid_from from ownerships order by id`), money = await g.purse("RR");
    expect(await out("CSK", "RR")).toBeNull();
    expect(await back("CSK", "RR")).toBeNull();
    expect(await g.q(`select id, player_id, price_lakh, acquired_via, valid_from from ownerships order by id`)).toEqual(before);
    expect(await g.purse("RR")).toBe(money);
    expect(await back("CSK", "RR")).toBe("already_changed");

    const [mine, theirs] = [(await ids("RR"))[0], (await ids("GT"))[0]];
    await played({ [mine]: 50, [theirs]: 40 });
    expect(await out("CSK", "RR")).toBeNull();
    await g.q(`insert into matches (match_no, home, away, starts_at) values (2, 'GT', 'MI', now() + interval '1 day')`);
    const rows = (await g.as("GT", `select leaderboard()`)).rows;
    expect(rows.at(-1)).toMatchObject({ participant_id: g.pid("RR"), out: true, points: 50 }); // earned points stay, the place goes
    expect(await g.err("RR", `select declare_power($1, 'surge')`, [(await g.q(`select id from matches where match_no = 2`))[0].id])).toBe("team_out");
    expect(await back("CSK", "RR")).toBeNull();
    expect((await ids("RR")).length).toBe(18);
    expect((await g.as("GT", `select leaderboard()`)).rows[0]).toMatchObject({ participant_id: g.pid("RR"), out: false, points: 50 });
  });

  it("keeps its players out of the auction that is still running, and lets the others go on", async () => {
    const kept = (await g.q(`select id from players where ipl_team = 'DC' and is_capped order by id limit 3`)).map((r) => r.id);
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    await g.as("CSK", `select admin_make_sets(4)`);
    await g.as("CSK", `select admin_record_retentions($1, $2)`, [g.pid("DC"), kept]);
    expect(await out("CSK", "DC")).toBeNull(); // dropped out right after retentions
    const waiting = () => g.q(`select l.id from lots l where l.player_id = any ($1)`, [kept]);
    expect(await waiting()).toEqual([]);
    expect(await g.err("CSK", `select admin_record_retentions($1, $2)`, [g.pid("DC"), []])).toBe("team_out");
    await g.as("CSK", `select admin_record_retentions($1, $2)`, [g.pid("GT"), (await g.q(`select id from players where ipl_team = 'GT' limit 1`)).map((r) => r.id)]);
    await g.as("CSK", `select admin_open_room('main')`);
    expect(await waiting()).toEqual([]);
    const lot = await g.as("CSK", `select host_start_lot()`);
    expect(await g.err("DC", `select place_bid($1, $2)`, [lot.id, lot.base_lakh])).toBe("team_out");
    await g.as("KKR", `select place_bid($1, $2)`, [lot.id, lot.base_lakh]);
    expect(await out("CSK", "KKR")).toBe("lot_in_progress");
    await g.as("CSK", `select host_hammer()`);
    expect(await out("CSK", "KKR")).toBeNull(); // bought one player, then left
    expect(await g.err("CSK", `select admin_undo_last()`)).toBe("team_out");
    // Starting the auction over brings everyone back with their retentions.
    await g.as("CSK", `select admin_clear_auction('YES')`);
    expect((await room("GT")).out).toEqual([]);
    expect(await ids("DC")).toEqual(kept);
    expect(await ids("KKR")).toEqual([]);
  });
});

describe("the first IPL match", () => {
  it("puts out every team under 18, once", async () => {
    await squads({ RR: 17, GT: 18, KKR: 3 });
    await g.q(`update participants set user_id = null where franchise_code not in ('RR', 'GT', 'KKR', 'SRH', 'CSK')`);
    await squads({ CSK: 18, SRH: 18, RR: 17, GT: 18, KKR: 3 });
    expect(await g.as("GT", `select season_check()`)).toBe(0); // no fixtures yet
    await fixture(`now() + interval '1 hour'`);
    expect((await room("GT")).check_due).toBe(false);
    expect(await g.as("GT", `select season_check()`)).toBe(0);
    expect((await ids("RR")).length).toBe(17);
    await g.q(`update matches set starts_at = now() - interval '1 minute'`);
    expect((await room("GT")).check_due).toBe(true);
    const all = await Promise.all((["GT", "RR", "SRH", "KKR"] as Team[]).map((t) => g.as<number>(t, `select season_check()`))); // every phone at once
    expect(all.reduce((a, b) => a + b)).toBe(2);
    expect((await room("GT")).out.sort()).toEqual([g.pid("RR"), g.pid("KKR")].sort());
    expect((await room("GT")).check_due).toBe(false);
    // An admin may think differently, and it isn't done again.
    expect(await back("SRH", "RR")).toBeNull();
    expect(await g.as("GT", `select season_check()`)).toBe(0);
    expect((await ids("RR")).length).toBe(17);
  });

  it("does nothing for an old fixture list, or a game that is still auctioning", async () => {
    await squads({ RR: 17 });
    await fixture(`now() - interval '300 days'`);
    expect(await g.as("GT", `select season_check()`)).toBe(0);
    await g.q(`update matches set starts_at = now() - interval '1 hour'`);
    await g.q(`update auction_state set open_room = 'main' where game_id = 1`);
    expect(await g.as("GT", `select season_check()`)).toBe(0);
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    expect(await g.as("GT", `select season_check()`)).toBe(0); // its moment has passed
    expect((await room("GT")).out).toEqual([]);
  });
});

describe("money for a player", () => {
  it("is a trade, and can be reversed", async () => {
    await squads({ RCB: 17, GT: 19 });
    const [p] = await ids("GT"), [rcb, gt] = [await g.purse("RCB"), await g.purse("GT")];
    const n = await g.as("RCB", `select trade_offer($1, '{}', $2, 800)`, [g.pid("GT"), [p]]);
    await g.as("GT", `select trade_answer($1, true)`, [n]);
    expect([(await ids("RCB")).length, (await ids("GT")).length]).toEqual([18, 18]);
    expect([await g.purse("RCB"), await g.purse("GT")]).toEqual([rcb - 800, gt + 800]);
    expect((await g.as<any>("KKR", `select trades_view()`)).trades[0]).toMatchObject({ from_lakh: 800, to_lakh: 0, status: "accepted" });
    await g.as("CSK", `select admin_reverse_trade($1)`, [n]);
    expect([(await ids("RCB")).length, await g.purse("RCB"), await g.purse("GT")]).toEqual([17, rcb, gt]);
    // Selling works the same way round.
    const m = await g.as("GT", `select trade_offer($1, $2, '{}', 0, 500)`, [g.pid("RCB"), [p]]);
    await g.as("RCB", `select trade_answer($1, true)`, [m]);
    expect(await ids("RCB")).toContain(p);
  });
});

describe("the Mini Auction", () => {
  it("has a date only admins set, and shows how many are unsold", async () => {
    const set = (t: Team, sql: string) => g.err(t, `select admin_set_mini(${sql})`);
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    expect((await room("GT")).mini).toBeNull(); // the main auction comes first
    await squads({ RR: 18, GT: 18 });
    expect((await room("GT")).mini).toEqual({ at: null, unsold: 249 - 36 });
    expect(await set("GT", `now() + interval '9 days'`)).toBe("admin_only");
    expect(await set("SRH", `now() - interval '1 day'`)).toBe("invalid_date");
    expect(await set("SRH", `'2027-05-02 20:00+05:30'`)).toBeNull();
    expect(new Date((await room("GT")).mini.at).toISOString()).toBe("2027-05-02T14:30:00.000Z");
    await out("CSK", "RR");
    expect((await room("GT")).mini.unsold).toBe(249 - 18);
    expect(await set("SRH", `null`)).toBeNull();
    expect((await room("GT")).mini.at).toBeNull();
  });
});

it("the rulebook says what the app does, in the first game and in new ones", async () => {
  const id = await g.as<number>("CSK", `select owner_create_game('New', 'green')`);
  for (const text of [await g.as<string>("CSK", `select rulebook()`, [], 1), await g.as<string>("CSK", `select rulebook()`, [], id)]) {
    expect(text).toContain("players for players, or money for a player");
    expect(text).toContain("when the first IPL match starts is out");
    expect(text).toContain("Only unsold players are in it");
    expect(text).not.toMatch(/release|Player-for-player/i);
  }
});

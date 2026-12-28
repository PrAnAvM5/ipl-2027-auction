import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
const id: Record<string, number> = {};
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
  await g.q(`update game_settings set min_squad = 1`); // the squads here are tiny; the real limit has its own test
  for (const n of ["Virat Kohli", "Rajat Patidar", "Ishan Kishan", "Rohit Sharma", "Ben Stokes"]) id[n] = await g.playerId(n);
  await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 1800 }, { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 }])]);
});
afterEach(async () => {
  expect((await g.q(`select health_check() h`))[0].h.purse_mismatches).toBe(0);
  await g.close();
});
const ASK = `select replacement_ask($1, $2)`;
const ask = (t: Team, out: string, into: string) => g.as<number>(t, ASK, [id[out], id[into]]);
const refuse = (t: Team, out: string, into: string) => g.err(t, ASK, [id[out], id[into]]);
const decide = (t: Team, n: number, yes = true) => g.as(t, `select admin_decide_replacement($1, $2)`, [n, yes]);
const squad = async (t: Team) => (await g.q(`select pl.name, o.price_lakh, o.acquired_via from ownerships o join players pl on pl.id = o.player_id where o.participant_id = $1 and o.valid_to is null order by 1`, [g.pid(t)]));
const view = (t: Team) => g.as<any[]>(t, `select replacements_view()`);
const match = (no: string, sql: string, points: Record<string, number>) => g.q(`select _import_matches(jsonb_build_array(jsonb_build_object('cricsheet_id', $1::text, 'date', (${sql})::date::text, 'teams', '["RCB","SRH"]'::jsonb, 'abandoned', false, 'players', $2::jsonb)))`,
  [no, JSON.stringify(Object.entries(points).map(([n, p]) => ({ player_id: id[n], points: p })))]);

describe("replacing an injured player", () => {
  it("needs an admin's yes, keeps the price, and moves no money", async () => {
    const money = await g.purse("RR");
    const n = await ask("RR", "Virat Kohli", "Ishan Kishan");
    expect((await squad("RR")).map((p) => p.name)).toEqual(["Virat Kohli"]);
    expect(await g.err("RR", `select admin_decide_replacement($1, true)`, [n])).toBe("admin_only");
    await decide("SRH", n);
    expect(await squad("RR")).toEqual([{ name: "Ishan Kishan", price_lakh: 1800, acquired_via: "replacement" }]);
    expect(await g.purse("RR")).toBe(money);
    expect(await g.err("SRH", `select admin_decide_replacement($1, true)`, [n])).toBe("already_changed");
    expect((await g.q(`select decided_by from replacements`))[0].decided_by).toBe(g.users.get("SRH"));
  });

  it("never lets a player count for two teams: after a trade he is free from Monday", async () => {
    await g.as("CSK", `select admin_assign_player($1, $2, 200)`, [id["Rohit Sharma"], g.pid("LSG")]);
    const t = await g.as("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [id["Virat Kohli"]], [id["Rajat Patidar"]]]);
    await g.as("GT", `select trade_answer($1, true)`, [t]); // Kohli counts for RR until Monday
    await decide("SRH", await ask("GT", "Virat Kohli", "Ishan Kishan"));
    await decide("SRH", await ask("LSG", "Rohit Sharma", "Virat Kohli"));
    const rows = await g.q(`select p.franchise_code c, o.valid_from = _next_monday() monday from ownerships o join participants p on p.id = o.participant_id
      where player_id = $1 and o.valid_to is distinct from o.valid_from order by o.valid_from`, [id["Virat Kohli"]]);
    expect(rows.map((r) => r.c)).toEqual(["RR", "LSG"]);
    expect(rows[1].monday).toBe(true);
    expect(await g.q(`select 1 from ownerships a join ownerships b on b.player_id = a.player_id and b.id > a.id and tstzrange(a.valid_from, a.valid_to) && tstzrange(b.valid_from, b.valid_to)`)).toEqual([]);
  });

  it("leaves earlier points where they are and counts the new player from the next match", async () => {
    await g.q(`update ownerships set valid_from = '2026-10-01'`);
    await match("a", `now() - interval '3 days'`, { "Virat Kohli": 100, "Ishan Kishan": 40 });
    await decide("CSK", await ask("RR", "Virat Kohli", "Ishan Kishan"));
    await match("b", `now() + interval '3 days'`, { "Virat Kohli": 7, "Ishan Kishan": 50 });
    const rr = (await g.as("KKR", `select leaderboard()`)).rows.find((r: any) => r.participant_id === g.pid("RR"));
    expect(rr.points).toBe(150);
  });

  it("gives a wanted player to the first request, also at the same instant; a no frees him", async () => {
    const said = await Promise.all([refuse("RR", "Virat Kohli", "Ishan Kishan"), refuse("GT", "Rajat Patidar", "Ishan Kishan")]);
    expect(said.sort()).toEqual(["asked_first", null].sort());
    const [open] = await g.q(`select id, participant_id from replacements`);
    await decide("CSK", open.id, false);
    const loser: [Team, string] = open.participant_id === g.pid("RR") ? ["GT", "Rajat Patidar"] : ["RR", "Virat Kohli"];
    await ask(loser[0], loser[1], "Ishan Kishan");
  });

  it("is refused for players who aren't yours, aren't free, or break the overseas limit, and during an auction", async () => {
    expect(await refuse("RR", "Rajat Patidar", "Ishan Kishan")).toBe("player_moved_on");
    expect(await refuse("RR", "Virat Kohli", "Rajat Patidar")).toBe("player_taken");
    const n = await ask("RR", "Virat Kohli", "Rohit Sharma");
    expect(await refuse("RR", "Virat Kohli", "Ishan Kishan")).toBe("already_asked");
    await g.as("RR", `select replacement_withdraw($1)`, [n]);
    expect(await g.err("GT", `select replacement_withdraw($1)`, [n])).toBe("no_such_trade");
    await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via) select id, $1, 0, 'auction' from players where is_overseas and name <> 'Ben Stokes' order by id limit 8`, [g.pid("RR")]);
    expect(await refuse("RR", "Virat Kohli", "Ben Stokes")).toBe("too_many_overseas");
    await g.q(`update auction_state set open_room = 'main' where game_id = 1`);
    expect(await refuse("RR", "Virat Kohli", "Ishan Kishan")).toBe("trades_closed");
  });

  it("is checked again when the admin says yes, and ends trade offers with the injured player", async () => {
    const n = await ask("RR", "Virat Kohli", "Ishan Kishan");
    const offer = await g.as<number>("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [id["Virat Kohli"]], [id["Rajat Patidar"]]]);
    await decide("CSK", n);
    expect((await g.q(`select status from trades where id = $1`, [offer]))[0].status).toBe("ended");
    const m = await ask("GT", "Rajat Patidar", "Rohit Sharma");
    await g.as("RR", `select trade_answer($1, true)`, [await g.as<number>("GT", `select trade_offer($1, $2, $3)`, [g.pid("RR"), [id["Rajat Patidar"]], [id["Ishan Kishan"]]])]);
    expect(await g.err("CSK", `select admin_decide_replacement($1, true)`, [m])).toBe("player_moved_on");
  });

  it("can be reversed by an admin", async () => {
    const n = await ask("RR", "Virat Kohli", "Ishan Kishan");
    await decide("CSK", n);
    expect(await g.err("RR", `select admin_reverse_replacement($1)`, [n])).toBe("admin_only");
    await g.as("SRH", `select admin_reverse_replacement($1)`, [n]);
    expect((await squad("RR")).map((p) => [p.name, p.price_lakh])).toEqual([["Virat Kohli", 1800]]);
    expect(await g.err("SRH", `select admin_reverse_replacement($1)`, [n])).toBe("already_changed");
    expect(await g.err("CSK", `select admin_load_squads('{"teams":{"RR":{"players":[]}}}')`)).toBe("season_started"); // a file would lose who had whom when
  });

  it("shows open requests to the team and admins only, decisions to all", async () => {
    const n = await ask("RR", "Virat Kohli", "Ishan Kishan");
    expect((await view("RR"))[0]).toMatchObject({ status: "open", out: "Virat Kohli", in: "Ishan Kishan" });
    expect(await view("CSK")).toHaveLength(1);
    expect(await view("GT")).toEqual([]);
    expect(Number((await g.as("GT", `select room_state()`)).replacements)).toBe(0);
    await decide("CSK", n);
    expect((await view("GT"))[0].status).toBe("approved");
  });
});

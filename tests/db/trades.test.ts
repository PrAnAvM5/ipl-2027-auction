import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
const id: Record<string, number> = {};
const NAMES = ["Virat Kohli", "Rajat Patidar", "Abhishek Sharma", "Ishan Kishan", "Rohit Sharma", "Ben Stokes"];
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
  await g.q(`update game_settings set min_squad = 1`); // the squads here are tiny; the real limit has its own test
  for (const n of NAMES) id[n] = await g.playerId(n);
  // RR: Kohli, Abhishek. GT: Patidar. CSK: Ishan. LSG: Rohit, Stokes.
  await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 1800 }, { player_id: id["Abhishek Sharma"], team: "RR", price_lakh: 1100 },
    { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 }, { player_id: id["Ishan Kishan"], team: "CSK", price_lakh: 1400 },
    { player_id: id["Rohit Sharma"], team: "LSG", price_lakh: 900 }, { player_id: id["Ben Stokes"], team: "LSG", price_lakh: 900 },
  ])]);
});
afterEach(async () => {
  // Whatever happened: money adds up, and nobody owns a player twice.
  expect((await g.q(`select health_check() h`))[0].h.purse_mismatches).toBe(0);
  expect(await g.q(`select player_id from ownerships where valid_to is null group by game_id, player_id having count(*) > 1`)).toEqual([]);
  await g.close();
});

const ids = (names: string[]) => names.map((n) => id[n]);
const args = (to: Team, give: string[], get: string[], pay = 0, take = 0) => [g.pid(to), ids(give), ids(get), pay, take];
const OFFER = `select trade_offer($1, $2, $3, $4, $5)`;
const offer = (from: Team, to: Team, give: string[], get: string[], pay = 0, take = 0) => g.as<number>(from, OFFER, args(to, give, get, pay, take));
const refuse = (from: Team, to: Team, give: string[], get: string[], pay = 0, take = 0) => g.err(from, OFFER, args(to, give, get, pay, take));
const accept = (t: Team, n: number) => g.as(t, `select trade_answer($1, true)`, [n]);
const view = async (t: Team) => (await g.as(t, `select trades_view()`)).trades as any[];
const owner = async (n: string) => (await g.q(`select p.franchise_code c from ownerships o join participants p on p.id = o.participant_id where o.player_id = $1 and o.valid_to is null`, [id[n]]))[0].c;
const log = async (n: number) => (await g.q(`select what from trade_log where trade_id = $1 order by id`, [n])).map((x) => x.what);
const match = (no: string, at: string, points: Record<string, number>) => g.q(`select _import_matches($1)`, [JSON.stringify([{
  cricsheet_id: no, date: at, teams: ["RCB", "SRH"], abandoned: false, players: Object.entries(points).map(([n, p]) => ({ player_id: id[n], points: p })) }])]);
const totals = async () => Object.fromEntries((await g.as("KKR", `select leaderboard()`)).rows.map((r: any) => [[...g.participants].find(([, v]) => v === r.participant_id)![0], r.points]));
/** A day in this trade's week (before its Monday) and one after it, in India. */
const around = async (n: number) => (await g.q(`select ((counts_from - interval '1 day') at time zone 'Asia/Kolkata')::date::text sunday, (counts_from at time zone 'Asia/Kolkata')::date::text monday from trades where id = $1`, [n]))[0];

describe("a trade", () => {
  it("swaps players and money at once, two for one, and is written down", async () => {
    const [rr, gt] = [await g.purse("RR"), await g.purse("GT")];
    const n = await offer("RR", "GT", ["Virat Kohli", "Abhishek Sharma"], ["Rajat Patidar"], 0, 250);
    expect(await owner("Virat Kohli")).toBe("RR"); // an offer changes nothing
    await accept("GT", n);
    expect([await owner("Virat Kohli"), await owner("Abhishek Sharma"), await owner("Rajat Patidar")]).toEqual(["GT", "GT", "RR"]);
    expect([await g.purse("RR"), await g.purse("GT")]).toEqual([rr + 1500 + 250, gt - 1500 - 250]); // 29 Cr of players for 14, and 2.5 extra
    const squads = (await g.as("KKR", `select room_state()`)).squads;
    expect(squads.find((s: any) => s.franchise_code === "GT").squad_count).toBe(2);
    expect(await g.q(`select what, actor from trade_log where trade_id = $1 order by id`, [n])).toEqual([{ what: "offered", actor: g.users.get("RR") }, { what: "accepted", actor: g.users.get("GT") }]);
    // The auction's own record stays as it was.
    const recap = await g.as("KKR", `select auction_recap()`);
    expect(recap.find((x: any) => x.player === "Virat Kohli")).toMatchObject({ participant_id: g.pid("RR"), price_lakh: 1800 });
  });

  it("gives points to the new team from Monday, and Sunday's to the old one", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await accept("GT", n);
    const { sunday, monday } = await around(n);
    await match("a", sunday, { "Virat Kohli": 100, "Rajat Patidar": 10 });
    expect(await totals()).toMatchObject({ RR: 100, GT: 10 });
    await match("b", monday, { "Virat Kohli": 50, "Rajat Patidar": 5 });
    expect(await totals()).toMatchObject({ RR: 105, GT: 60 });
    expect((await g.q(`select extract(isodow from counts_from at time zone 'Asia/Kolkata')::int d, to_char(counts_from at time zone 'Asia/Kolkata', 'HH24:MI') t, counts_from > now() f from trades`))[0]).toEqual({ d: 1, t: "00:00", f: true });
  });

  it("lets a player be traded on in the same week; only the last team scores from Monday", async () => {
    await accept("GT", await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]));
    const n = await offer("GT", "LSG", ["Virat Kohli"], ["Rohit Sharma"]);
    await accept("LSG", n);
    expect(await owner("Virat Kohli")).toBe("LSG");
    const { sunday, monday } = await around(n);
    await match("a", sunday, { "Virat Kohli": 100 });
    await match("b", monday, { "Virat Kohli": 50 });
    expect(await totals()).toMatchObject({ RR: 100, GT: 0, LSG: 50 });
  });

  it("keeps Power Surge and Kill Switch with whoever has the player on match day", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await accept("GT", n);
    const mon = (await g.q(`select counts_from t from trades`))[0].t as Date;
    const at = (h: number) => new Date(mon.getTime() + h * 3_600_000).toISOString();
    await g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify([{ match_no: 1, home: "RCB", away: "SRH", starts_at: at(240) }])]);
    const [m] = await g.q(`select id from matches where match_no = 1`);
    const detail = await g.as("KKR", `select match_detail($1)`, [m.id]);
    expect(detail.find((p: any) => p.name === "Virat Kohli").owner_id).toBe(g.pid("GT"));
    expect(await g.err("GT", `select declare_power($1, 'kill', $2)`, [m.id, id["Virat Kohli"]])).toBe("own_player");
    // The same match moved to before Monday: he is still RR's.
    await g.q(`update trades set counts_from = counts_from + interval '30 days'`);
    await g.q(`update ownerships set valid_to = valid_to + interval '30 days' where valid_to is not null`);
    await g.q(`update ownerships set valid_from = valid_from + interval '30 days' where acquired_via = 'trade'`);
    expect(await g.err("RR", `select declare_power($1, 'kill', $2)`, [m.id, id["Virat Kohli"]])).toBe("own_player");
    await g.as("GT", `select declare_power($1, 'kill', $2)`, [m.id, id["Virat Kohli"]]);
  });
});

describe("the price difference", () => {
  // Kohli 18 Cr, Abhishek 11 (RR); Patidar 14 (GT); Rohit 9, Stokes 9 (LSG).
  const purses = async (...t: Team[]) => Promise.all(t.map((x) => g.purse(x)));
  it("goes to the team that gives the more expensive player, and back when the trade is reversed", async () => {
    const [rr, gt, all] = [await g.purse("RR"), await g.purse("GT"), (await g.q(`select sum(purse_lakh)::int s from participants where game_id = 1`))[0].s];
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    expect((await view("GT")).find((t) => t.id === n)).toMatchObject({ diff_lakh: -400, from_lakh: 0, to_lakh: 0 });
    expect(await purses("RR", "GT")).toEqual([rr, gt]); // an offer moves nothing
    await accept("GT", n);
    expect(await purses("RR", "GT")).toEqual([rr + 400, gt - 400]);
    // His price travels with him, so the next swap uses it.
    expect((await g.q(`select price_lakh from ownerships where player_id = $1 and valid_to is null`, [id["Virat Kohli"]]))[0].price_lakh).toBe(1800);
    const lsg = await g.purse("LSG"), m = await offer("LSG", "GT", ["Rohit Sharma"], ["Virat Kohli"]);
    await accept("GT", m);
    expect(await purses("LSG", "GT")).toEqual([lsg - 900, gt - 400 + 900]);
    expect((await g.q(`select sum(purse_lakh)::int s from participants where game_id = 1`))[0].s).toBe(all); // money only moves
    await g.as("CSK", `select admin_reverse_trade($1)`, [m]);
    await g.as("CSK", `select admin_reverse_trade($1)`, [n]);
    expect(await purses("RR", "GT", "LSG")).toEqual([rr, gt, lsg]);
  });
  it("counts whole groups, and extra money from either side comes on top", async () => {
    const [rr, gt, lsg] = await purses("RR", "GT", "LSG");
    await accept("LSG", await offer("RR", "LSG", ["Virat Kohli", "Abhishek Sharma"], ["Rohit Sharma"], 0, 100)); // 29 for 9: LSG pays 20 + 1
    expect(await purses("RR", "LSG")).toEqual([rr + 2100, lsg - 2100]);
    await accept("GT", await offer("LSG", "GT", ["Ben Stokes"], ["Rajat Patidar"], 0, 200)); // LSG owes 5 and gets 2 extra
    expect(await purses("LSG", "GT")).toEqual([lsg - 2100 - 300, gt + 300]);
    await accept("GT", await offer("RR", "GT", [], ["Ben Stokes"], 50)); // for money alone nothing else moves
    expect(await purses("RR", "GT")).toEqual([rr + 2100 - 50, gt + 350]);
  });
  it("must be affordable, when offered and when accepted", async () => {
    const spend = (t: Team, left: number) => g.q(`with x as (update participants set purse_lakh = $2 where id = $1 returning id) insert into purse_ledger (participant_id, delta_lakh, reason)
      select $1, $2 - 12000 - (select coalesce(sum(delta_lakh), 0) from purse_ledger where participant_id = $1), 'test' from x`, [g.pid(t), left]);
    await spend("GT", 399);
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"])).toBe("not_enough_money");
    expect(await refuse("GT", "RR", ["Rajat Patidar"], ["Virat Kohli"])).toBe("not_enough_money"); // whoever asks
    await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 1, 0); // RR adds 0.01, so GT can
    await spend("GT", 400);
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await spend("GT", 100);
    expect(await g.err("GT", `select trade_answer($1, true)`, [n])).toBe("not_enough_money");
    expect(await owner("Virat Kohli")).toBe("RR");
    await spend("GT", 5000);
    await g.q(`update ownerships set price_lakh = 1500 where player_id = $1 and valid_to is null`, [id["Virat Kohli"]]);
    expect(await g.err("GT", `select trade_answer($1, true)`, [n])).toBe("prices_changed"); // nobody pays what he didn't agree to
  });
});

describe("what can't be offered", () => {
  it("is refused with a reason", async () => {
    await g.q(`update participants set purse_lakh = 0 where id = $1`, [g.pid("RR")]);
    await g.q(`insert into purse_ledger (participant_id, delta_lakh, reason) select $1, -sum, 'test' from (select 12000 + sum(delta_lakh) sum from purse_ledger where participant_id = $1) x`, [g.pid("RR")]);
    expect(await refuse("RR", "GT", ["Abhishek Sharma"], ["Rajat Patidar"])).toBe("not_enough_money"); // empty purse, and he costs more
    expect(await refuse("RR", "GT", [], ["Rajat Patidar"], 1)).toBe("not_enough_money");
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 0, 99999)).toBe("not_enough_money"); // nor ask for what they lack
    expect(await refuse("RR", "GT", ["Rohit Sharma"], ["Rajat Patidar"])).toBe("player_moved_on"); // not mine
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rohit Sharma"])).toBe("player_moved_on"); // not theirs
    expect(await refuse("RR", "GT", [], ["Rajat Patidar"], 0)).toBe("one_side_empty"); // a present
    expect(await refuse("RR", "GT", ["Virat Kohli"], [])).toBe("one_side_empty");
    expect(await refuse("RR", "GT", [], [], 0, 100)).toBe("one_side_empty");
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 5, 5)).toBe("invalid_money");
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], -5)).toBe("invalid_money");
    expect(await refuse("RR", "GT", ["Virat Kohli", "Virat Kohli"], ["Rajat Patidar"])).toBe("invalid_trade");
    expect(await refuse("RR", "RR", ["Virat Kohli"], ["Abhishek Sharma"])).toBe("own_team");
    await g.q(`update participants set user_id = null where id = $1`, [g.pid("GT")]);
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"])).toBe("nobody_there");
    expect(await g.q(`select 1 from trades`)).toEqual([]);
  });

  it("includes squads over 25 and more than 8 overseas, but there is no minimum", async () => {
    const fill = (t: Team, n: number, overseas: boolean) => g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
      select id, $1, 0, 'auction' from players where is_overseas = $2 and id not in (select player_id from ownerships) order by id limit $3`, [g.pid(t), overseas, n]);
    await fill("GT", 24, false); // 25 now
    expect(await refuse("RR", "GT", ["Virat Kohli", "Abhishek Sharma"], ["Rajat Patidar"])).toBe("squad_full");
    await g.as("RR", OFFER, args("GT", ["Virat Kohli"], ["Rajat Patidar"])); // one for one still works
    await fill("CSK", 8, true);
    expect(await refuse("LSG", "CSK", ["Ben Stokes"], ["Ishan Kishan"])).toBe("too_many_overseas");
    await accept("CSK", await offer("LSG", "CSK", ["Rohit Sharma"], ["Ishan Kishan"]));
  });

  it("is anything while an auction is on", async () => {
    await g.q(`update auction_state set open_room = 'main' where game_id = 1`);
    expect(await refuse("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"])).toBe("trades_closed");
    expect((await g.as("RR", `select trades_view()`)).open).toBe(false);
  });
});

describe("answers", () => {
  it("can only come from the other team, once", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    for (const t of ["RR", "CSK", "SRH", "KKR"] as Team[]) expect(await g.err(t, `select trade_answer($1, true)`, [n])).toBe("no_such_trade");
    expect(await g.err("GT", `select trade_withdraw($1)`, [n])).toBe("no_such_trade");
    await g.as("GT", `select trade_answer($1, false)`, [n]);
    expect(await owner("Virat Kohli")).toBe("RR");
    expect(await g.err("GT", `select trade_answer($1, true)`, [n])).toBe("already_changed");
    expect(await log(n)).toEqual(["offered", "ignored"]);
  });

  it("can't come after the offer was taken back, or after Sunday", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await g.as("RR", `select trade_withdraw($1)`, [n]);
    expect(await g.err("GT", `select trade_answer($1, true)`, [n])).toBe("already_changed");
    const late = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await g.q(`update trades set ends_at = now() - interval '1 second' where id = $1`, [late]);
    expect(await g.err("GT", `select trade_answer($1, true)`, [late])).toBe("already_changed");
    expect((await view("RR")).find((t) => t.id === late).status).toBe("ended");
  });

  it("are checked again: the player or the money may be gone by then", async () => {
    const a = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 5000);
    await accept("LSG", await offer("RR", "LSG", ["Abhishek Sharma"], ["Rohit Sharma"], 5000));
    expect(await g.err("GT", `select trade_answer($1, true)`, [a])).toBe("not_enough_money");
    expect(await owner("Virat Kohli")).toBe("RR");
  });

  it("end the other offers with the same player; the first yes wins, also at the same instant", async () => {
    const a = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    const b = await offer("RR", "LSG", ["Virat Kohli"], ["Rohit Sharma"]);
    const c = await offer("RR", "LSG", ["Abhishek Sharma"], ["Ben Stokes"]);
    const said = await Promise.all([g.err("GT", `select trade_answer($1, true)`, [a]), g.err("LSG", `select trade_answer($1, true)`, [b])]);
    expect(said.filter((x) => x === null)).toHaveLength(1);
    expect(said).toContain("already_changed");
    const states = Object.fromEntries((await g.q(`select id, status from trades`)).map((t) => [t.id, t.status]));
    expect([states[a], states[b]].sort()).toEqual(["accepted", "ended"]);
    expect(states[c]).toBe("open");
  });

  it("survive many teams trading at the same moment", async () => {
    const n = await Promise.all([offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]), offer("GT", "LSG", ["Rajat Patidar"], ["Rohit Sharma"]),
      offer("LSG", "CSK", ["Rohit Sharma"], ["Ishan Kishan"]), offer("CSK", "RR", ["Ishan Kishan"], ["Virat Kohli"])]);
    const said = await Promise.all((["GT", "LSG", "CSK", "RR"] as Team[]).map((t, i) => g.err(t, `select trade_answer($1, true)`, [n[i]])));
    expect(said.every((x) => x === null || x === "already_changed")).toBe(true);
    expect(said.filter((x) => x === null).length).toBeGreaterThan(0);
  });
});

describe("who sees what", () => {
  it("keeps open offers between the two teams, even from admins", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    expect((await view("GT"))[0]).toMatchObject({ id: n, status: "open", from_id: g.pid("RR") });
    for (const t of ["CSK", "SRH", "KKR"] as Team[]) expect(await view(t)).toEqual([]);
    const seen = async (t: Team) => Number((await g.as(t, `select room_state()`)).trades);
    expect(await seen("CSK")).toBe(0);
    expect(await seen("GT")).toBeGreaterThan(0);
    expect(await g.err("CSK", `select admin_reverse_trade($1)`, [n])).toBe("no_such_trade");
    for (const t of ["trades", "trade_players", "trade_log"]) expect(await g.err("CSK", `select * from ${t}`)).toContain("permission denied");
    await accept("GT", n);
    expect((await view("KKR"))[0]).toMatchObject({ status: "accepted" });
    expect((await view("KKR"))[0].answered_at).toBeTruthy();
  });

  it("ends a person's open offers when they leave", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await g.as("GT", `select ask_to_leave(true)`);
    await g.as("CSK", `select admin_decide_leave($1, true)`, [g.pid("GT")]);
    expect(await log(n)).toEqual(["offered", "ended"]);
    const m = await offer("RR", "LSG", ["Virat Kohli"], ["Rohit Sharma"]);
    await g.as("LSG", `select delete_my_account('DELETE')`);
    expect(await log(m)).toEqual(["offered", "ended"]);
  });
});

describe("reversing", () => {
  it("before Monday leaves no trace in the squads", async () => {
    const before = await g.q(`select id, player_id, participant_id, valid_from, valid_to from ownerships order by id`);
    const [rr, gt] = [await g.purse("RR"), await g.purse("GT")];
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 300);
    await accept("GT", n);
    expect(await g.err("RR", `select admin_reverse_trade($1)`, [n])).toBe("admin_only");
    await g.as("SRH", `select admin_reverse_trade($1)`, [n]);
    expect(await g.q(`select id, player_id, participant_id, valid_from, valid_to from ownerships order by id`)).toEqual(before);
    expect([await g.purse("RR"), await g.purse("GT")]).toEqual([rr, gt]);
    expect(await g.err("SRH", `select admin_reverse_trade($1)`, [n])).toBe("already_changed");
    expect(await log(n)).toEqual(["offered", "accepted", "reversed"]);
  });

  it("later gives the players back but not the points", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await accept("GT", n);
    // Pretend that was three weeks ago.
    await g.q(`update trades set counts_from = counts_from - interval '21 days'`);
    await g.q(`update ownerships set valid_from = '2026-10-01' where acquired_via <> 'trade'`);
    await g.q(`update ownerships set valid_to = valid_to - interval '21 days' where valid_to is not null`);
    await g.q(`update ownerships set valid_from = valid_from - interval '21 days' where acquired_via = 'trade'`);
    const [d] = await g.q(`select ((counts_from + interval '1 day') at time zone 'Asia/Kolkata')::date::text during, (now() + interval '2 days')::date::text after from trades`);
    await match("a", d.during, { "Virat Kohli": 100 });
    await g.as("CSK", `select admin_reverse_trade($1)`, [n]);
    await match("b", d.after, { "Virat Kohli": 50 });
    expect(await owner("Virat Kohli")).toBe("RR");
    expect(await totals()).toMatchObject({ GT: 100, RR: 50 });
  });

  it("is refused once a player was traded on, until that trade is reversed too", async () => {
    const a = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]);
    await accept("GT", a);
    const b = await offer("GT", "LSG", ["Virat Kohli"], ["Rohit Sharma"]);
    await accept("LSG", b);
    expect(await g.err("CSK", `select admin_reverse_trade($1)`, [a])).toBe("player_moved_on");
    await g.as("CSK", `select admin_reverse_trade($1)`, [b]);
    await g.as("CSK", `select admin_reverse_trade($1)`, [a]);
    expect([await owner("Virat Kohli"), await owner("Rajat Patidar"), await owner("Rohit Sharma")]).toEqual(["RR", "GT", "LSG"]);
  });

  it("is refused when the money has been spent", async () => {
    const n = await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"], 5000);
    await accept("GT", n);
    await g.q(`insert into purse_ledger (participant_id, delta_lakh, reason) values ($1, $2, 'spent')`, [g.pid("GT"), -(await g.purse("GT"))]);
    await g.q(`update participants set purse_lakh = 0 where id = $1`, [g.pid("GT")]);
    expect(await g.err("CSK", `select admin_reverse_trade($1)`, [n])).toBe("not_enough_money");
    expect(await owner("Virat Kohli")).toBe("GT"); // all or nothing
  });
});

describe("forecast and fixtures", () => {
  const f = (mean: number) => JSON.stringify({ teams: [{ team: "RR", mean }], players: [{ team: "RR", player: "x" }] });
  it("say how many trades came after the forecast, and can be undone", async () => {
    await g.as("CSK", `select admin_load_forecast($1)`, [f(1)]);
    await accept("GT", await offer("RR", "GT", ["Virat Kohli"], ["Rajat Patidar"]));
    expect(await g.as("RR", `select forecast_view()`)).toMatchObject({ trades_since: 1, players: null, previous: false });
    await g.as("CSK", `select admin_load_forecast($1)`, [f(2)]);
    const now = async () => g.as("CSK", `select forecast_view()`);
    expect(await now()).toMatchObject({ teams: [{ mean: 2 }], trades_since: 0, previous: true });
    expect(await g.err("SRH", `select admin_undo_forecast()`)).toBe("owner_only");
    await g.as("CSK", `select admin_undo_forecast()`);
    expect(await now()).toMatchObject({ teams: [{ mean: 1 }], trades_since: 1 });
    await g.as("CSK", `select admin_undo_forecast()`);
    expect((await now()).teams[0].mean).toBe(2);
    await g.q(`update forecast set previous = null`);
    await g.as("CSK", `select admin_undo_forecast()`);
    expect(await now()).toBeNull();
    expect(await g.err("CSK", `select admin_undo_forecast()`)).toBe("no_backup");
  });

  it("put back the fixtures from before the last load, and again", async () => {
    const load = (rows: object[]) => g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify(rows)]);
    const one = { match_no: 1, home: "RCB", away: "SRH", starts_at: "2027-03-27T19:30:00+05:30", venue: "Bengaluru" };
    const list = async () => (await g.as("CSK", `select admin_fixtures()`)).rows.map((m: any) => `${m.match_no} ${m.home}`);
    expect(await g.err("CSK", `select admin_undo_fixtures()`)).toBe("no_backup");
    await load([one]);
    await load([{ ...one, home: "GT" }, { ...one, match_no: 2, home: "CSK" }]);
    expect(await list()).toEqual(["1 GT", "2 CSK"]);
    await g.as("CSK", `select admin_undo_fixtures()`);
    expect(await list()).toEqual(["1 RCB"]);
    await g.as("CSK", `select admin_undo_fixtures()`);
    expect(await list()).toEqual(["1 GT", "2 CSK"]);
    await g.as("RR", `select declare_power((select id from matches where match_no = 2), 'surge')`).catch(() => null);
    await g.q(`insert into power_cards (participant_id, match_id, kind) select $1, id, 'surge' from matches where match_no = 2 on conflict do nothing`, [g.pid("RR")]);
    expect(await g.err("CSK", `select admin_undo_fixtures()`)).toBe("has_power_cards");
    expect(await list()).toEqual(["1 GT", "2 CSK"]);
    for (const x of ["admin_undo_fixtures()", "admin_fixtures()"]) expect(await g.err("SRH", `select ${x}`)).toBe("owner_only");
  });
});

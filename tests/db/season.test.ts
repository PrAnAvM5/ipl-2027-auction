import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
const id: Record<string, number> = {};
beforeEach(async () => {
  g = await Game.create();
  for (const n of ["Virat Kohli", "Rajat Patidar", "Tim David", "Abhishek Sharma", "Ishan Kishan", "Rohit Sharma"]) id[n] = await g.playerId(n);
  // Kohli (RCB) belongs to RR, Patidar (RCB) to GT, Abhishek (SRH) to RR, Ishan (SRH) to CSK. Tim David is unowned.
  await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([
    { player_id: id["Virat Kohli"], team: "RR", price_lakh: 1800 }, { player_id: id["Rajat Patidar"], team: "GT", price_lakh: 1400 },
    { player_id: id["Abhishek Sharma"], team: "RR", price_lakh: 1100 }, { player_id: id["Ishan Kishan"], team: "CSK", price_lakh: 1400 },
  ])]);
  await fixtures([{ match_no: 1, home: "RCB", away: "SRH", starts_at: "2027-03-27T19:30:00+05:30" }, { match_no: 2, home: "CSK", away: "MI", starts_at: "2027-03-28T15:30:00+05:30" }]);
});
afterEach(async () => { await g.close(); });

const fixtures = (rows: object[]) => g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify(rows)]);
const played = (over: object = {}, points: Record<string, number> = { "Virat Kohli": 151, "Rajat Patidar": 45, "Tim David": 48, "Abhishek Sharma": -2 }) =>
  g.q(`select _import_matches($1)`, [JSON.stringify([{
    cricsheet_id: "c1", date: "2027-03-27", match_no: 1, teams: ["SRH", "RCB"], abandoned: false,
    players: Object.entries(points).map(([n, p]) => ({ player_id: id[n], points: p, breakdown: { runs: p } })), unlinked: [], ...over,
  }])]);
const power = (t: Team, m: number, kind: string, target?: string): [Team, string, unknown[]] => [t, `select declare_power($1, $2, $3)`, [m, kind, target ? id[target] : null]];
const totals = async () => {
  const b = await g.as("KKR", `select leaderboard()`);
  return Object.fromEntries(b.rows.map((r: { participant_id: string; points: number }) => [[...g.participants].find(([, v]) => v === r.participant_id)![0], r.points]));
};
const left = async (t: Team) => {
  const b = await g.as(t, `select leaderboard()`);
  const r = b.rows.find((x: { participant_id: string }) => x.participant_id === g.pid(t));
  return [r.surges_left, r.kills_left];
};
/** Pretends the clock is this many minutes before match 1. */
const minutesBefore = (n: number) => g.q(`update matches set starts_at = clock_timestamp() + make_interval(mins => $1) where match_no = 1`, [n]);

describe("points", () => {
  it("start at zero and go to whoever owned the player, negatives included", async () => {
    expect((await totals()).RR).toBe(0);
    await played();
    expect(await totals()).toMatchObject({ RR: 149, GT: 45, CSK: 0, KKR: 0 });
    const b = await g.as("KKR", `select leaderboard()`);
    expect(b).toMatchObject({ matches_done: 1, last_day: "2027-03-27" });
    expect(b.rows[0].participant_id).toBe(g.pid("RR"));
    expect(b.rows[0].last_day_points).toBe(149);
  });

  it("can be imported twice without counting twice, and follow later revisions", async () => {
    await played();
    await played({}, { "Virat Kohli": 143 });
    expect(await totals()).toMatchObject({ RR: 143, GT: 0 });
    expect(await g.q(`select 1 from matches`)).toHaveLength(2); // matched the fixture, made no new one
  });

  it("stay with the old team after a trade", async () => {
    await played();
    await g.q(`update ownerships set valid_to = '2027-03-29 00:00+05:30' where player_id = $1`, [id["Virat Kohli"]]);
    await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from) values ($1, $2, 1800, 'trade', '2027-03-29 00:00+05:30')`, [id["Virat Kohli"], g.pid("LSG")]);
    await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: "c9", date: "2027-04-02", teams: ["RCB", "KKR"], abandoned: false, players: [{ player_id: id["Virat Kohli"], points: 60 }] }])]);
    expect(await totals()).toMatchObject({ RR: 149, LSG: 60 });
    const old = await g.as("RR", `select team_points($1)`, [g.pid("RR")]);
    expect(old.find((p: { name: string }) => p.name === "Virat Kohli")).toMatchObject({ points: 151, matches: 1, owned: false });
  });

  it("survive loading the auction result again after the season has begun", async () => {
    await played();
    await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([{ player_id: id["Virat Kohli"], team: "RR", price_lakh: 1750 }])]);
    expect((await totals()).RR).toBe(151);
  });

  it("use Dream11's figure once an admin enters it, even after a new import", async () => {
    await played();
    await g.as("CSK", `select admin_correct_points($1, $2, $3)`, [1, id["Virat Kohli"], 157]);
    await played();
    expect((await totals()).RR).toBe(155);
    const kohli = (await g.as("GT", `select match_detail(1)`)).find((p: { name: string }) => p.name === "Virat Kohli");
    expect(kohli).toMatchObject({ base: 157, calculated: 151, corrected: true, points: 157 });
    await g.as("CSK", `select admin_correct_points($1, $2, null)`, [1, id["Virat Kohli"]]);
    expect((await totals()).RR).toBe(149);
    expect(await g.err("RR", `select admin_correct_points(1, $1, 500)`, [id["Virat Kohli"]])).toBe("admin_only");
    expect(await g.err("CSK", `select admin_correct_points(2, $1, 5)`, [id["Virat Kohli"]])).toBe("match_not_done");
  });

  it("record a match that wasn't in the fixtures, and one that moved to another day", async () => {
    await played({ cricsheet_id: "x", teams: ["GT", "LSG"], date: "2027-05-30", match_no: null, stage: "Final" });
    await played({ date: "2027-03-29" });
    const m = await g.q(`select match_no, stage, (starts_at at time zone 'Asia/Kolkata')::text t from matches where status = 'done' order by id`);
    expect(m).toEqual([{ match_no: 1, stage: null, t: "2027-03-29 19:30:00" }, { match_no: null, stage: "Final", t: "2027-05-30 19:30:00" }]);
  });
});

describe("Power Surge", () => {
  it("doubles the whole team's match, negatives too, and says so in the chat", async () => {
    await g.as(...power("RR", 1, "surge"));
    await played();
    expect((await totals()).RR).toBe(298);
    expect(await left("RR")).toEqual([4, 1]);
    expect((await g.q(`select body from chat_messages`))[0].body).toBe("Power Surge for RCB v SRH");
  });

  it("is limited to five, once per match", async () => {
    await fixtures([3, 4, 5, 6].map((n) => ({ match_no: n, home: "GT", away: "KKR", starts_at: `2027-04-0${n}T19:30:00+05:30` })));
    await g.as(...power("RR", 1, "surge"));
    expect(await g.err(...power("RR", 1, "surge"))).toBe("already_declared");
    for (const m of [2, 3, 4, 5]) await g.as(...power("RR", m, "surge"));
    expect(await g.err(...power("RR", 6, "surge"))).toBe("none_left");
  });

  it("closes one hour before the match", async () => {
    await minutesBefore(61);
    await g.as(...power("RR", 1, "surge"));
    await minutesBefore(59);
    expect(await g.err(...power("GT", 1, "surge"))).toBe("too_late");
    expect(await g.err(...power("GT", 1, "kill", "Virat Kohli"))).toBe("too_late");
  });
});

describe("Kill Switch", () => {
  it("makes one opposing player worth zero and beats Power Surge", async () => {
    await g.as(...power("RR", 1, "surge"));
    await g.as(...power("GT", 1, "kill", "Virat Kohli"));
    await played();
    expect(await totals()).toMatchObject({ RR: -4, GT: 45 });
    expect(await left("GT")).toEqual([5, 0]);
    expect(await g.err(...power("GT", 2, "kill", "Virat Kohli"))).toBe("none_left");
  });

  it("only hits an opponent's player from the match, first come first served", async () => {
    expect(await g.err(...power("RR", 1, "kill", "Virat Kohli"))).toBe("own_player");
    expect(await g.err(...power("RR", 1, "kill", "Rohit Sharma"))).toBe("not_in_this_match");
    expect(await g.err(...power("RR", 1, "kill", "Tim David"))).toBe("nobody_owns_him");
    expect(await g.err(...power("RR", 1, "kill"))).toBe("not_in_this_match");
    const both = await Promise.all([g.err(...power("GT", 1, "kill", "Virat Kohli")), g.err(...power("CSK", 1, "kill", "Virat Kohli"))]);
    expect(both.sort()).toEqual(["already_targeted", null].sort());
  });

  it("two taps at once can't spend the same card twice", async () => {
    const both = await Promise.all([g.err(...power("KKR", 1, "kill", "Virat Kohli")), g.err(...power("KKR", 1, "kill", "Ishan Kishan"))]);
    expect(both.filter((e) => e === null)).toHaveLength(1);
    expect(both).toContain("none_left");
  });

  it("is used up even if the target doesn't play", async () => {
    await g.as(...power("GT", 1, "kill", "Ishan Kishan"));
    await played();
    expect(await left("GT")).toEqual([5, 0]);
  });
});

describe("abandoned matches", () => {
  it("count for nobody and give the cards back", async () => {
    await g.as(...power("RR", 1, "surge"));
    await g.as(...power("GT", 1, "kill", "Virat Kohli"));
    await played({ abandoned: true });
    expect(await totals()).toMatchObject({ RR: 0, GT: 0 });
    expect([await left("RR"), await left("GT")]).toEqual([[5, 1], [5, 1]]);
  });

  it("can be decided by an admin, which an import doesn't undo", async () => {
    await played();
    await g.as("CSK", `select admin_set_abandoned(1, true)`);
    await played();
    expect((await totals()).RR).toBe(0);
    await g.as("CSK", `select admin_set_abandoned(1, false)`);
    expect((await totals()).RR).toBe(149);
    expect(await g.err("RR", `select admin_set_abandoned(1, true)`)).toBe("owner_only");
  });
});

describe("fixtures", () => {
  it("can be loaded again when times change, but never rewrite a match that happened or has cards", async () => {
    await g.as(...power("RR", 2, "surge"));
    expect(await fixtures([{ match_no: 2, home: "CSK", away: "MI", starts_at: "2027-03-28T19:30:00+05:30" }])).toBe(1);
    const change = JSON.stringify([{ match_no: 2, home: "CSK", away: "DC", starts_at: "2027-03-28T19:30:00+05:30" }]);
    expect(await g.err("CSK", `select admin_load_fixtures($1)`, [change])).toBe("has_power_cards");
    await played();
    expect(await fixtures([{ match_no: 1, home: "CSK", away: "DC", starts_at: "2027-06-01T19:30:00+05:30" }])).toBe(0);
    const bad = JSON.stringify([{ match_no: 7, home: "CSK", away: "XXX", starts_at: "2027-03-28T19:30:00+05:30" }]);
    expect(await g.err("CSK", `select admin_load_fixtures($1)`, [bad])).toBe("invalid_row");
    expect(await g.err("RR", `select admin_load_fixtures('[]')`)).toBe("owner_only");
  });

  it("list each team's points and cards per match", async () => {
    await g.as(...power("RR", 1, "surge"));
    await played({ unlinked: [{ id: "zz", name: "S Joon", team: "RCB" }] });
    const list = await g.as("GT", `select match_list()`);
    expect(list[0]).toMatchObject({ status: "done", locked: true, unlinked: [], totals: { [g.pid("RR")]: 298, [g.pid("GT")]: 45 } });
    expect(list[1]).toMatchObject({ status: "scheduled", locked: false, cards: [], totals: {} });
    expect((await g.as("CSK", `select match_list()`))[0].unlinked).toHaveLength(1);
  });
});

describe("who may see and do what", () => {
  it("shows player forecasts to CSK alone, not even to the other admin", async () => {
    const f = JSON.stringify({ teams: [{ team: "PBKS", mean: 10814 }], players: [{ player: "Virat Kohli", mean: 700 }] });
    expect(await g.as("RR", `select forecast_view()`)).toBeNull();
    await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
    expect(await g.err("SRH", `select admin_load_forecast($1)`, [f])).toBe("owner_only");
    await g.as("CSK", `select admin_load_forecast($1)`, [f]);
    expect((await g.as("CSK", `select forecast_view()`)).players).toHaveLength(1);
    for (const t of ["SRH", "RR"] as const) expect(await g.as(t, `select forecast_view()`)).toMatchObject({ teams: [{ team: "PBKS", mean: 10814 }], players: null });
    expect(await g.err("SRH", `select players from forecast`)).toContain("permission denied");
  });

  it("keeps the tables and the import out of reach of the app", async () => {
    for (const t of ["matches", "match_points", "point_corrections", "power_cards", "forecast", "_scored"])
      expect(await g.err("CSK", `select * from ${t}`), t).toContain("permission denied");
    expect(await g.err("CSK", `select _import_matches('[]')`)).toContain("permission denied");
  });

  it("links a player to his Cricsheet id once, and never two to one", async () => {
    const joon = await g.playerId("Siddharth Joon");
    await g.as("CSK", `select admin_link_player('newid', $1)`, [joon]);
    expect(await g.err("CSK", `select admin_link_player('other', $1)`, [joon])).toBe("already_linked");
    expect((await g.q(`select count(*)::int n from players where cricsheet_id is null`))[0].n).toBe(9);
  });
});

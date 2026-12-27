import { afterEach, beforeEach, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game, p: number;
beforeEach(async () => { g = await Game.create(); p = await g.playerId("Virat Kohli"); await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from) values ($1, $2, 200, 'auction', '2027-01-01')`, [p, g.pid("CSK")]); });
afterEach(() => g.close());

const day = "2027-04-05";
const provisional = (points: number, teams = ["GT", "RCB"], date = day) => g.q(`select _import_provisional($1) n`, [JSON.stringify([{ date, starts_at: `${date}T14:00:00Z`, teams, stage: null, players: [{ player_id: p, points, breakdown: { runs: points } }] }])]).then((r) => r[0].n);
const cricsheet = (points: number, date = day) => g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: `c-${date}`, date, match_no: 12, teams: ["RCB", "GT"], abandoned: false, players: [{ player_id: p, points, breakdown: { runs: points } }] }])]);
const board = async () => { const b = await g.as<any>("CSK", `select leaderboard()`); return { points: b.rows.find((r: any) => r.participant_id === g.pid("CSK")).points, provisional: b.provisional.length, done: b.matches_done }; };
const fixture = () => g.q(`insert into matches (match_no, home, away, starts_at) values (12, 'RCB', 'GT', '${day}T19:30:00+05:30')`);

it("Cricsheet replaces provisional points, and never the other way round", async () => {
  await fixture();
  expect(await provisional(70)).toBe(1);
  expect(await board()).toEqual({ points: 70, provisional: 1, done: 1 });
  expect((await g.as<any[]>("CSK", `select match_list()`))[0]).toMatchObject({ match_no: 12, status: "done", provisional: true });
  expect(await provisional(72)).toBe(1); // a better card
  await cricsheet(81);
  expect(await board()).toEqual({ points: 81, provisional: 0, done: 1 });
  expect(await provisional(70)).toBe(0); // the half-hourly job comes by again
  expect(await board()).toEqual({ points: 81, provisional: 0, done: 1 });
});

it("an admin's own figure stays on top of both", async () => {
  await fixture();
  await provisional(70);
  const [m] = await g.q(`select id from matches`);
  await g.as("CSK", `select admin_correct_points($1, $2, 90)`, [m.id, p]);
  expect((await board()).points).toBe(90);
  await cricsheet(81);
  expect((await board()).points).toBe(90);
});

it("works without fixtures, and keeps two matches of the same teams apart", async () => {
  await provisional(10);
  await cricsheet(11);
  await provisional(20, ["RCB", "GT"], "2027-04-09"); // the same two again four days later
  expect(await board()).toEqual({ points: 31, provisional: 1, done: 2 });
  await cricsheet(22, "2027-04-09");
  expect(await board()).toEqual({ points: 33, provisional: 0, done: 2 });
});

it("leaves abandoned matches and practice seasons alone", async () => {
  await g.q(`insert into matches (match_no, home, away, starts_at, status, status_fixed) values (12, 'RCB', 'GT', '${day}T19:30:00+05:30', 'abandoned', true)`);
  await g.q(`insert into matches (game_id, cricsheet_id, home, away, starts_at) values (2, 'practice-1', 'CSK', 'MI', '${day}T19:30:00+05:30')`);
  expect(await provisional(70)).toBe(0);
  expect(await provisional(5, ["CSK", "MI"])).toBe(1);
  expect(await g.q(`select status from matches where cricsheet_id = 'practice-1'`)).toEqual([{ status: "scheduled" }]);
});

it("only the scores key can store them", async () => {
  expect(await g.err("CSK", `select _import_provisional('[]')`)).toContain("permission denied");
  expect(await g.err("CSK", `select scores_provisional('x', '[]')`)).toContain("permission denied");
  await g.q(`select _add_score_key($1)`, ["k".repeat(40)]);
  await expect(g.q(`select scores_provisional('wrong', '[]')`)).rejects.toThrow("wrong_key");
  expect((await g.q(`select scores_provisional($1, '[]') n`, ["k".repeat(40)]))[0].n).toBe(0);
});

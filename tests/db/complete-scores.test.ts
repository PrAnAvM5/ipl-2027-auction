import { afterEach, beforeEach, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game, kohli: number, salt: number, gill: number;
const own = (p: number, t: Team, from = "2027-01-01", to: string | null = null) =>
  g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from, valid_to) values ($1, $2, 200, 'auction', $3, $4)`, [p, g.pid(t), from, to]);
beforeEach(async () => {
  g = await Game.create();
  [kohli, salt, gill] = [await g.playerId("Virat Kohli"), await g.playerId("Phil Salt"), await g.playerId("Shubman Gill")];
  await own(kohli, "CSK"); await own(salt, "CSK"); await own(gill, "KKR");
});
afterEach(() => g.close());

interface File { players?: [number, number, object?][]; unlinked?: object[]; headcount?: object; id?: string; date?: string }
const cricsheet = ({ players = [[kohli, 50], [salt, 40], [gill, 30]], unlinked = [], headcount = { RCB: 12, GT: 12 }, id = "a", date = "2027-04-05" }: File = {}) =>
  g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: id, date, match_no: 1, teams: ["RCB", "GT"], abandoned: false, unlinked, headcount, players: players.map(([player_id, points, breakdown]) => ({ player_id, points, breakdown: breakdown ?? {} })) }])]);
const card = (players: [number, number][]) => g.q(`select _import_provisional($1)`, [JSON.stringify([{ date: "2027-04-05", starts_at: "2027-04-05T14:00:00Z", teams: ["RCB", "GT"], players: players.map(([player_id, points]) => ({ player_id, points })) }])]);
const match = async () => (await g.as<any[]>("KKR", `select match_list()`))[0];
const gaps = async () => (await match()).gaps.map((x: any) => [x.player, x.why, x.participant_id === g.pid("CSK") ? "CSK" : "KKR"]);
const log = async () => (await g.as<any>("CSK", `select admin_score_log()`)).log.map((l: any) => l.body).reverse();

it("is complete when everybody is there", async () => {
  await cricsheet();
  expect(await gaps()).toEqual([]);
  expect((await g.as<any>("KKR", `select leaderboard()`)).gaps).toEqual([]);
});

it("names the team and the player when the file has him under an unknown name, until he is linked", async () => {
  const unlinked = [{ id: "x1", name: "V Kohli", team: "RCB", maybe: [kohli] }, { id: "x2", name: "N Obody", team: "RCB", maybe: [] }];
  await cricsheet({ players: [[salt, 40], [gill, 30]], unlinked });
  expect(await gaps()).toEqual([["Virat Kohli", "name", "CSK"]]); // the other one belongs to nobody, so nothing is missing
  expect((await g.as<any>("KKR", `select leaderboard()`)).gaps).toMatchObject([{ player: "Virat Kohli", participant_id: g.pid("CSK"), home: "RCB" }]);
  await cricsheet(); // linked, and the job came by again
  expect(await gaps()).toEqual([]);
  expect(await log()).toEqual(["Final points for 2 players.", "Changed: Virat Kohli nothing to 50."]);
});

it("notices someone who was on the scorecard and isn't in the file", async () => {
  await card([[kohli, 48], [salt, 40]]);
  expect(await gaps()).toEqual([]); // provisional says so itself
  await cricsheet({ players: [[salt, 40], [gill, 30]] });
  expect(await gaps()).toEqual([["Virat Kohli", "card", "CSK"]]);
  expect(await log()).toContain("Changed: Virat Kohli 48 to nothing.".replace("Changed: ", "Changed: Shubman Gill nothing to 30, "));
});

it("notices a file with too few players of a team", async () => {
  await cricsheet({ players: [[gill, 30]], headcount: { RCB: 9, GT: 12 } });
  expect(await gaps()).toEqual([["Phil Salt", "team", "CSK"], ["Virat Kohli", "team", "CSK"]]);
  expect((await g.q(`select health_check() h`))[0].h.incomplete_matches).toBe(1);
});

it("an admin fills the gap with Dream11's figure, or the owner says he didn't play", async () => {
  await cricsheet({ players: [[gill, 30]], headcount: { RCB: 9, GT: 12 } });
  const id = (await match()).id;
  await g.as("CSK", `select admin_correct_points($1, $2, 61)`, [id, kohli]);
  expect(await gaps()).toEqual([["Phil Salt", "team", "CSK"]]);
  expect(await g.err("KKR", `select admin_not_played($1, $2)`, [id, salt])).toBe("owner_only");
  await g.as("CSK", `select admin_not_played($1, $2)`, [id, salt]);
  await g.as("CSK", `select admin_not_played($1, $2)`, [id, salt]);
  expect(await gaps()).toEqual([]);
  expect((await g.as<any>("CSK", `select leaderboard()`)).rows.find((r: any) => r.participant_id === g.pid("CSK")).points).toBe(61);
  expect((await log()).filter((x: string) => x === "Phil Salt did not play.")).toHaveLength(1);
});

it("blames the team that owned him on the day, and nobody when he had no team", async () => {
  const unlinked = [{ id: "x1", name: "V Kohli", team: "RCB", maybe: [kohli] }];
  await g.q(`update ownerships set valid_to = '2027-04-01' where player_id = $1`, [kohli]);
  await cricsheet({ players: [], unlinked });
  expect(await gaps()).toEqual([]);
  await own(kohli, "KKR", "2027-04-01");
  expect(await gaps()).toEqual([["Virat Kohli", "name", "KKR"]]);
});

it("logs only news, and dot balls on top of a provisional score are none", async () => {
  await card([[kohli, 50], [salt, 40]]);
  await card([[kohli, 50], [salt, 40]]);
  await cricsheet({ players: [[kohli, 57, { dots: 7 }], [salt, 32], [gill, 4]] });
  await cricsheet({ players: [[kohli, 57, { dots: 7 }], [salt, 32], [gill, 4]] });
  await cricsheet({ players: [[kohli, 59, { dots: 7 }], [salt, 32], [gill, 4]] });
  expect(await log()).toEqual(["Provisional points for 2 players.", "Final points for 3 players, in place of the provisional ones.", "Changed: Phil Salt 40 to 32.", "Changed: Virat Kohli 57 to 59."]);
});

it("says when points are late", async () => {
  await g.q(`insert into matches (match_no, home, away, starts_at) values (5, 'CSK', 'MI', now() - interval '5 hours'), (6, 'CSK', 'GT', now() - interval '13 hours')`);
  await g.q(`insert into matches (match_no, home, away, starts_at, status, provisional) values (7, 'CSK', 'RR', now() - interval '3 days', 'done', true), (8, 'CSK', 'KKR', now() - interval '6 days', 'done', true)`);
  const late = (await g.as<any[]>("KKR", `select match_list()`)).filter((m) => m.late).map((m) => m.match_no);
  expect(late.sort()).toEqual([6, 8]);
  expect((await g.q(`select health_check() h`))[0].h.late_matches).toBe(2);
  expect((await g.as<any>("CSK", `select admin_score_log()`)).late).toHaveLength(2);
});

it("keeps how the jobs went: the last success stays, and the same failure is logged once", async () => {
  await g.q(`select _add_score_key($1)`, ["k".repeat(40)]);
  const run = (ok: boolean, note: string) => g.q(`select scores_run($1, 'cricsheet', $2, $3)`, ["k".repeat(40), ok, note]);
  await run(true, "5 matches."); await run(false, "No file."); await run(false, "No file."); await run(false, "Timeout.");
  const s = await g.as<any>("CSK", `select admin_score_log()`);
  expect(s.runs).toMatchObject([{ source: "cricsheet", note: "Timeout." }]);
  expect(Date.parse(s.runs[0].ok_at)).toBeLessThan(Date.parse(s.runs[0].tried_at));
  expect(s.log.map((l: any) => [l.problem, l.body])).toEqual([[true, "Timeout."], [true, "No file."]]);
  await expect(g.q(`select scores_run('wrong', 'cricsheet', true, '')`)).rejects.toThrow("wrong_key");
  expect(await g.err("KKR", `select admin_score_log()`)).toBe("owner_only");
});

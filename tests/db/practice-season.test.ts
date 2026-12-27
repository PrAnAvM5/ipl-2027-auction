import { afterEach, beforeEach, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(() => g.close());

it("a practice season stays inside its own game", async () => {
  const at = "now() - interval '3 days'", p = await g.playerId("Ben Stokes");
  await g.q(`insert into participants (game_id, franchise_code, display_name, email, user_id) values (2, 'CSK', 'x', 'csk@two', $1)`, [g.users.get("CSK")]);
  await g.q(`update games set own_matches = true where id = 2`);
  await g.q(`insert into matches (match_no, home, away, starts_at) values (1, 'CSK', 'MI', now() + interval '2 days')`);
  const [m] = await g.q(`insert into matches (game_id, cricsheet_id, home, away, starts_at, status) values (2, 'practice-1', 'RR', 'GT', ${at}, 'done') returning id`);
  await g.q(`insert into matches (game_id, cricsheet_id, home, away, starts_at) values (2, 'practice-2', 'RCB', 'GT', now() + interval '1 day')`);
  await g.q(`insert into match_points (match_id, player_id, points) values ($1, $2, 50)`, [m.id, p]);
  const [team] = await g.q(`select id from participants where game_id = 2 and franchise_code = 'CSK'`);
  await g.q(`insert into ownerships (game_id, player_id, participant_id, price_lakh, acquired_via, valid_from) values (2, $1, $2, 200, 'auction', now() - interval '9 days')`, [p, team.id]);
  const list = async (game: number) => (await g.as<{ home: string }[]>("CSK", `select match_list()`, [], game)).map((x) => x.home);
  expect(await list(1)).toEqual(["CSK"]);
  expect(await list(2)).toEqual(["RR", "RCB"]);
  expect(await g.as("CSK", `select leaderboard()`, [], 1)).toMatchObject({ matches_done: 0 });
  const two = await g.as<any>("CSK", `select leaderboard()`, [], 2);
  expect(two.matches_done).toBe(1);
  expect(two.rows.find((r: any) => r.participant_id === team.id).points).toBe(50);
  expect((await g.as<any>("CSK", `select home()`)).next_match.home).toBe("CSK"); // not the practice match of tomorrow
  // Loading fixtures and scores leaves the practice season alone.
  await g.as("CSK", `select admin_load_fixtures('[{"match_no":1,"home":"CSK","away":"SRH","starts_at":"2027-04-01T19:30:00+05:30"}]')`);
  await g.q(`select _import_matches(jsonb_build_array(jsonb_build_object('cricsheet_id', 'real', 'date', (now() + interval '1 day')::date, 'match_no', 7, 'teams', '["RCB","GT"]'::jsonb, 'abandoned', false, 'players', '[]'::jsonb)))`);
  expect(await list(2)).toEqual(["RR", "RCB"]);
  expect(await g.q(`select status from matches where cricsheet_id = 'practice-2'`)).toEqual([{ status: "scheduled" }]);
  await g.q(`delete from games where id = 2`).catch((e: Error) => expect(e.message).toBe("")); // goes with its game
});

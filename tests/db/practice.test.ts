import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Game, TEAMS } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });
const sql = readFileSync("supabase/staging/game2_practice.sql", "utf8");

it("sets up Game 2 on staging once: eight teams, two admins, retentions, and nobody retained in a set", async () => {
  await g.su.query(sql); // no test logins, as in production
  expect(await g.q(`select 1 from participants where game_id = 2`)).toEqual([]);

  const play = TEAMS.filter((t) => t !== "DC" && t !== "MI");
  for (const t of play) await g.q(`update auth.users set email = $1 where id = $2`, [`${t.toLowerCase()}@ipl2027.test`, g.users.get(t)]);
  await g.q(`select _default_teams(2)`);
  await g.su.query(sql);
  const teams = await g.q(`select franchise_code code, is_admin, rtm_cards, purse_lakh, (select count(*)::int from ownerships o where o.participant_id = p.id) n from participants p where game_id = 2 and user_id is not null order by 1`);
  expect(teams.map((t) => t.code)).toEqual([...play].sort());
  expect(teams.filter((t) => t.is_admin).map((t) => t.code)).toEqual(["CSK", "SRH"]);
  for (const t of teams) {
    expect(t.n).toBeGreaterThan(0);
    expect(t.rtm_cards).toBe(6 - t.n);
    expect(t.purse_lakh).toBeLessThan(12000);
  }
  const v = await g.as<any>("SRH", `select sets_view()`, [], 2);
  expect(v.sets).toHaveLength(6);
  const [{ n }] = await g.q(`select count(*)::int n from ownerships where game_id = 2`);
  expect(v.sets.flatMap((s: any) => s.players)).toHaveLength(249 - n);
  expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ owned_in_sets: 0, purse_mismatches: 0 });

  const before = await g.q(`select id from ownerships where game_id = 2 order by 1`);
  await g.su.query(sql); // the next deploy
  expect(await g.q(`select id from ownerships where game_id = 2 order by 1`)).toEqual(before);
});

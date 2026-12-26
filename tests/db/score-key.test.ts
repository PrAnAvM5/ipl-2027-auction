import { afterEach, beforeEach, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });
const key = (n: number) => `key-${n}-`.padEnd(40, "x");
async function anon(sql: string, params: unknown[]) {
  const c = await g.su.connect();
  try {
    await c.query("begin");
    await c.query("set local role anon");
    return Object.values((await c.query(sql, params)).rows[0])[0] as any;
  } finally {
    await c.query("rollback");
    c.release();
  }
}

it("stores scores with a deployed key and with nothing else", async () => {
  await g.q(`select _add_score_key($1)`, [key(1)]);
  expect(await anon(`select scores_players($1)`, [key(1)])).toHaveLength(249);
  const match = [{ cricsheet_id: "x", date: "2027-04-01", teams: ["RCB", "SRH"], abandoned: false, players: [{ player_id: await g.playerId("Virat Kohli"), points: 10 }] }];
  expect(await anon(`select scores_import($1, $2)`, [key(1), JSON.stringify(match)])).toBe(1);
  for (const k of [key(2), "", null]) {
    await expect(anon(`select scores_import($1, $2)`, [k, JSON.stringify(match)])).rejects.toThrow("wrong_key");
    await expect(anon(`select scores_players($1)`, [k])).rejects.toThrow("wrong_key");
  }
  await expect(anon(`select _add_score_key($1)`, [key(3)])).rejects.toThrow("permission denied");
  await expect(anon(`select _import_matches($1)`, [JSON.stringify(match)])).rejects.toThrow("permission denied");
  expect(await g.err("CSK", `select scores_players($1)`, [key(1)])).toContain("permission denied");
  expect(JSON.stringify(await g.q(`select * from score_keys`))).not.toContain(key(1));
});

it("keeps the last five keys, so an earlier deployment still works", async () => {
  for (let i = 0; i < 7; i++) await g.q(`select _add_score_key($1)`, [key(i)]);
  await expect(anon(`select scores_players($1)`, [key(1)])).rejects.toThrow("wrong_key");
  expect(await anon(`select scores_players($1)`, [key(2)])).toHaveLength(249);
});

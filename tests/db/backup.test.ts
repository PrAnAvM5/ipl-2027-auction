import { afterEach, beforeEach, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });
const KEY = "backup-key-".padEnd(40, "x");
const LOCK = { publicKey: { kty: "RSA", n: "x", e: "AQAB" }, locked: "x", salt: "x", iv: "x" };
async function anon(sql: string, p: unknown[]) {
  const c = await g.su.connect();
  try {
    await c.query("begin; set local role anon");
    const r = Object.values((await c.query(sql, p)).rows[0])[0] as any;
    await c.query("commit");
    return r;
  } catch (e) { await c.query("rollback"); throw e; } finally { c.release(); }
}
async function restore(data: unknown) {
  const c = await g.su.connect();
  try {
    await c.query("begin; set local session_replication_role = replica");
    const { rows } = await c.query(`select _restore_backup($1) r`, [JSON.stringify(data)]);
    await c.query("commit");
    return rows[0].r as string;
  } finally { c.release(); }
}
const all = async () => {
  const out: Record<string, string[]> = {};
  for (const { t } of await g.q(`select _backup_tables() t`)) out[t] = (await g.q(`select to_jsonb(x)::text j from ${t} x`)).map((r) => r.j).sort();
  return out;
};

it("copies everything but private chats and keys, and puts it back exactly", async () => {
  await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
  await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([{ player_id: await g.playerId("Virat Kohli"), team: "RR", price_lakh: 1800 }, { player_id: await g.playerId("Rajat Patidar"), team: "GT", price_lakh: 1400 }])]);
  await g.q(`update game_settings set min_squad = 1`);
  const n = await g.as<number>("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [await g.playerId("Virat Kohli")], [await g.playerId("Rajat Patidar")]]);
  await g.as("GT", `select trade_answer($1, true)`, [n]);
  await g.as("RR", `select send_chat('hello')`);
  await g.as("RR", `select team_send($1, 'private words')`, [g.pid("GT")]);
  await g.as("RR", `select save_review(5, 'good')`);
  await g.q(`select _add_backup_key($1)`, [KEY]);
  expect(await anon(`select backup_export($1)`, [KEY])).toBeNull(); // not set up yet
  await g.as("CSK", `select owner_set_backup_lock($1)`, [JSON.stringify(LOCK)]);
  const copy = await anon(`select backup_export($1)`, [KEY]);
  expect(copy.lock).toEqual(LOCK);
  expect(JSON.stringify(copy)).not.toContain("private words");
  expect(copy.data.tables.score_keys).toBeUndefined();
  await g.q(`update backup_settings set last_at = null`);

  const before = await all();
  await g.q(`update participants set purse_lakh = 1, display_name = 'ruined'`);
  await g.q(`delete from trades`);
  await g.q(`delete from ownerships`);
  await g.q(`delete from chat_messages`);
  await expect(g.q(`select _restore_backup($1)`, [JSON.stringify(copy.data)])).rejects.toThrow("use_the_restore_script");
  expect(await restore(copy.data)).toContain("rows from");
  const after = await all();
  for (const t of Object.keys(before)) expect(after[t], t).toEqual(before[t]);
  // And life goes on: new rows get new numbers, the rules work again.
  await g.as("RR", `select send_chat('still here')`);
  expect((await g.q(`select health_check() h`))[0].h.purse_mismatches).toBe(0);
  await expect(g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via) values (1, gen_random_uuid(), 1, 'auction')`)).rejects.toThrow("foreign key");
});

it("gives people their teams back in an empty project, by their confirmed email", async () => {
  await g.q(`select _add_backup_key($1)`, [KEY]);
  await g.as("CSK", `select owner_set_backup_lock($1)`, [JSON.stringify(LOCK)]);
  const { data } = await anon(`select backup_export($1)`, [KEY]);
  await g.q(`delete from auth.users`);
  await restore(data);
  expect(await g.q(`select 1 from participants where user_id is not null`)).toEqual([]);
  await g.su.query(`insert into auth.users (id, email, email_confirmed_at) values (gen_random_uuid(), 'rr@test', now())`);
  expect(await g.q(`select franchise_code c from participants where user_id is not null`)).toEqual([{ c: "RR" }]);
});

it("is closed to everyone else", async () => {
  await g.q(`select _add_backup_key($1)`, [KEY]);
  await g.q(`select _add_score_key($1)`, ["score-key-".padEnd(40, "y")]);
  await expect(anon(`select backup_export($1)`, ["score-key-".padEnd(40, "y")])).rejects.toThrow("wrong_key"); // the scores key isn't enough
  await expect(anon(`select scores_players($1)`, [KEY])).rejects.toThrow("wrong_key"); // nor the other way round
  await expect(anon(`select backup_export(null)`, [])).rejects.toThrow("wrong_key");
  expect(await g.err("CSK", `select backup_export($1)`, [KEY])).toContain("permission denied");
  expect(await g.err("RR", `select backup_status()`)).toBe("owner_only");
  expect(await g.err("RR", `select owner_set_backup_lock($1)`, [JSON.stringify(LOCK)])).toBe("owner_only");
  expect(await g.err("CSK", `select owner_set_backup_lock($1)`, [JSON.stringify({ ...LOCK, publicKey: { ...LOCK.publicKey, d: "private" } })])).toBe("invalid_lock");
  expect(await g.err("CSK", `select _restore_backup('{}')`)).toContain("permission denied");
});

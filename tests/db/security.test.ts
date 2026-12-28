import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeAll(async () => {
  g = await Game.create(false);
  await g.q(`insert into ownerships (player_id, participant_id, price_lakh, acquired_via) values (1, $1, 100, 'auction')`, [g.pid("RR")]);
  await g.as("RR", `select team_send($1, 'secret words')`, [g.pid("GT")]);
  await g.as("RR", `select send_chat('hello')`);
  await g.as("RR", `select save_review(5, 'secret review')`);
});
afterAll(async () => { await g.close(); });

/** Runs one statement the way a browser would, as someone with or without an account, and always takes it back. */
async function as(role: "anon" | "authenticated", uid: string | null, sql: string, params: unknown[] = [], game = "1") {
  const c = await g.su.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    await c.query("select set_config('request.headers', $1, true)", [JSON.stringify({ "x-game": game })]);
    return { rows: (await c.query(sql, params)).rows, error: null as string | null };
  } catch (e) {
    return { rows: [], error: (e as Error).message };
  } finally {
    await c.query("rollback");
    c.release();
  }
}
const functions = (role: string) => g.q<{ call: string; name: string }>(`select p.proname as name,
    p.proname || '(' || coalesce((select string_agg('null::' || format_type(t, null), ', ' order by i) from unnest(p.proargtypes) with ordinality x (t, i)), '') || ')' as call
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prorettype <> 'trigger'::regtype and has_function_privilege($1, p.oid, 'execute') order by 1`, [role]);
const tables = () => g.q<{ t: string }>(`select relname t from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v') order by 1`);

it("every function of ours has a fixed search path", async () => {
  const loose = await g.q<{ f: string }>(`select p.oid::regprocedure::text as f from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`);
  expect(loose.map((r) => r.f)).toEqual([]);
});

describe("someone who isn't signed in", () => {
  it("can call only the health check and the locked calls of our own jobs", async () => {
    expect((await functions("anon")).map((f) => f.name).filter((n) => !n.startsWith("_"))).toEqual(["backup_export", "health_check", "scores_import", "scores_players", "scores_provisional", "scores_run"]);
  });
  it("can read and write no table", async () => {
    for (const { t } of await tables()) {
      expect((await as("anon", null, `select * from ${t} limit 1`)).error, t).toContain("permission denied");
      expect((await as("anon", null, `delete from ${t}`)).error, t).toMatch(/permission denied|cannot delete/);
    }
  });
});

describe("someone with an account but no game", () => {
  const stranger = randomUUID();
  beforeAll(async () => { await g.su.query(`insert into auth.users (id, email) values ($1, 'stranger@test')`, [stranger]); });

  it("learns nothing from any function, also when naming a game", async () => {
    for (const f of await functions("authenticated")) {
      const r = await as("authenticated", stranger, `select ${f.call} as out`);
      const said = JSON.stringify(r.rows);
      expect(said, f.name).not.toMatch(/secret|hello| owner"|@test|CSK|franchise_code|price_lakh/);
    }
  });
  it("sees no rows in any table and can't change any", async () => {
    for (const { t } of await tables()) {
      const r = await as("authenticated", stranger, `select * from ${t} limit 1`);
      if (!r.error && !["players", "franchises", "matches", "match_points", "bid_steps", "game_settings"].includes(t)) expect(r.rows, t).toEqual([]);
      expect((await as("authenticated", stranger, `update ${t} set ${"game_id"} = 1`)).error, t).toBeTruthy();
      expect((await as("authenticated", stranger, `delete from ${t}`)).error, t).toMatch(/permission denied|cannot delete/);
    }
  });
});

describe("a player", () => {
  it("can't write to any table directly, only through the rules", async () => {
    for (const { t } of await tables()) for (const verb of [`delete from ${t}`, `insert into ${t} default values`])
      expect((await as("authenticated", g.users.get("RR")!, verb)).error, `${verb}`).toMatch(/permission denied|cannot (delete|insert)/);
  });
  it("can't reach the retired admin tools, and neither can a co-admin", async () => {
    await g.q(`update participants set is_admin = true where franchise_code = 'SRH'`);
    for (const t of ["RR", "SRH", "CSK"] as const) for (const f of ["admin_adjust_purse", "admin_assign_player", "admin_release_player", "admin_set_phase", "admin_set_rtm_cards", "admin_upsert_participant", "admin_add_team", "admin_remove_team"])
      expect((await functions("authenticated")).map((x) => x.name), `${t} ${f}`).not.toContain(f);
  });
  it("can't smuggle SQL in through any text", async () => {
    const evil = `'); drop table participants; update participants set purse_lakh = 999999; --`;
    await g.as("RR", `select send_chat($1)`, [evil]);
    await g.as("RR", `select team_send($1, $2)`, [g.pid("GT"), evil]);
    await g.as("RR", `select save_review(1, $1)`, [evil]);
    await g.as("CSK", `select admin_save_rulebook($1)`, [evil]);
    await g.as("CSK", `select admin_update_game($1, 'yellow')`, [evil.slice(0, 40)]);
    expect((await g.q(`select max(purse_lakh) p, count(*)::int n from participants where game_id = 1`))[0]).toEqual({ p: 12000, n: 10 });
    expect((await g.as<any[]>("RR", `select chat_feed('main')`)).at(-1)!.body).toBe(evil); // kept as plain words
    for (const game of ["1; drop table lots", "1 or 1=1", "-1", "99999999999999"]) expect((await as("authenticated", g.users.get("RR")!, `select room_state()`, [], game)).rows).toEqual([]);
  });
});

it("an email address counts only once it is confirmed", async () => {
  await g.su.query(`update participants set user_id = null, email = 'friend@test' where game_id = 1 and franchise_code = 'DC'`);
  const thief = randomUUID();
  await g.su.query(`insert into auth.users (id, email, email_confirmed_at) values ($1, 'friend@test', null)`, [thief]);
  expect(await g.q(`select user_id from participants where game_id = 1 and franchise_code = 'DC'`)).toEqual([{ user_id: null }]);
});

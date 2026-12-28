import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Game, TEAMS } from "./harness";

let g: Game;
const uid = new Map<string, string>();
const setup = (over: object = {}) => JSON.stringify({ games: 1, teams: ["CSK", "GT", "KKR", "RCB", "SRH", "PBKS"].map((code) => ({ code, style: "random" })), me: "CSK", mischief: 60, chance: 50, spend: 50, speed: "fast", until: "auction", season: 2026, seed: 7, ...over });
const one = async <T>(q: string, p: unknown[] = []) => Object.values((await g.q(q, p))[0])[0] as T;
const bugs = (run: number) => g.q<{ body: string }>(`select body from bot_log where run_id = $1 and level = 'bug'`, [run]).then((r) => r.map((x) => x.body));

/** What the runner does for real, in one go: bots linked, everybody retains two, 21 players each, auction over. */
async function fill(game: number) {
  for (const [code, id] of uid) await g.q(`update participants set user_id = $1, is_admin = $4 where game_id = $2 and franchise_code = $3 and user_id is null`, [id, game, code, code === "GT"]);
  const teams = (await g.q<{ franchise_code: string }>(`select franchise_code from participants where game_id = $1 order by 1`, [game])).map((r) => r.franchise_code);
  const pool = (await g.q<{ id: number }>(`select id from players where not is_overseas order by md5(name)`)).map((r) => r.id);
  await g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams: Object.fromEntries(teams.map((t, i) => [t, { players: pool.slice(i * 21, i * 21 + 21).map((player_id) => ({ player_id, price_lakh: 200 })) }])) })], game);
  await g.q(`update auction_state set finished = true, open_room = null where game_id = $1`, [game]);
}

beforeAll(async () => {
  g = await Game.create();
  for (const t of TEAMS) {
    uid.set(t, randomUUID());
    await g.su.query(`insert into auth.users (id, email) values ($1, $2)`, [uid.get(t), `${t.toLowerCase()}@robots.ipl2027.test`]);
  }
  for (const y of [2025, 2026]) {
    const { matches } = JSON.parse(readFileSync(`scripts/bots/season-${y}.json`, "utf8"));
    await g.q(`insert into bot_seasons select $1, (m ->> 'no')::int, m ->> 'stage', m ->> 'home', m ->> 'away', (m ->> 'date')::date, (m ->> 'abandoned')::boolean, m -> 'players' from jsonb_array_elements($2::jsonb) m`, [y, JSON.stringify(matches)]);
  }
});
afterAll(() => g.close());

describe("who may play with bots", () => {
  it("nobody on the live site, where the test teams don't exist", async () => {
    expect(await g.err("CSK", `select bots_start($1)`, [setup()])).toBe("staging_only");
    expect((await g.as<{ bots: boolean }>("CSK", `select home()`)).bots).toBe(false);
  });
  it("only the platform owner on staging", async () => {
    await g.su.query(`insert into auth.users (id, email) values ($1, 'csk@ipl2027.test')`, [randomUUID()]);
    for (const f of ["bots_start('{}')", "bots_view()", "bots_log(1)", "bots_delete(1)", "bots_process(1)", "bots_game(1)", "bots_trade(1)", "bots_season(1, 2026)", "bots_go(1)", "bots_stop(1)", "bots_play_on(1, 'season')", "bots_note(1, '')"])
      expect(await g.err("RR", `select ${f}`), f).toBe("owner_only");
    expect((await g.as<{ bots: boolean }>("CSK", `select home()`)).bots).toBe(true);
    expect((await g.as<{ bots: boolean }>("RR", `select home()`)).bots).toBe(false);
  });
  it("never touches a game made by a person", async () => {
    for (const f of ["bots_process(1)", "bots_season(1, 2026)", "bots_trade(1)"]) expect(await g.err("CSK", `select ${f}`), f).toBe("no_such_game");
    expect(await g.as("CSK", `select bots_game(1)`)).toBeNull();
  });
});

describe("a bot game", () => {
  let run: number, game: number;
  it("is made with the chosen teams, and you in the first one", async () => {
    expect(await g.err("CSK", `select bots_start($1)`, [setup({ games: 9 })])).toBe("invalid_setup");
    expect(await g.err("CSK", `select bots_start($1)`, [setup({ me: "MI" })])).toBe("invalid_setup");
    run = await g.as("CSK", `select bots_start($1)`, [setup({ games: 2 })]);
    const games = await g.q<{ id: number; name: string }>(`select id, name from games where bot_run = $1 order by id`, [run]);
    expect(games.map((x) => x.name)).toEqual([`Bots ${run}A`, `Bots ${run}B`]);
    game = games[0].id;
    expect(await one(`select count(*)::int from participants where game_id = $1`, [game])).toBe(6);
    expect(await one(`select string_agg(franchise_code, ',') from participants where game_id in ($1, $2) and user_id is not null`, [game, games[1].id])).toBe("CSK");
    expect(await g.err("CSK", `select bots_start($1)`, [setup()])).toBe("already_running");
    expect(await g.err("CSK", `select bots_delete($1)`, [run])).toBe("already_running");
  });
  it("loads a real season, and cards can be played before each match", async () => {
    await fill(game);
    await g.q(`update bot_runs set status = 'done' where id = $1`, [run]);
    expect(await g.as("CSK", `select bots_season($1, 2026)`, [game])).toBe(74);
    expect(await g.err("CSK", `select bots_season($1, 2026)`, [game])).toBe("season_loaded");
    const bar = await g.as<{ next: { id: number }; done: number; matches: number }>("CSK", `select bots_game($1)`, [game]);
    expect(bar).toMatchObject({ done: 0, matches: 74, next: { stage: "Match 1" } });
    await g.as("CSK", `select declare_power($1, 'surge')`, [bar.next.id], game);
    const r = await g.as<{ done: { no: number }[]; wrong: number; left: number }>("CSK", `select bots_process($1, 1)`, [game]);
    expect(r).toMatchObject({ done: [{ no: 1 }], wrong: 0, left: 73 });
    const [m] = await g.q(`select status, starts_at < now() past, provisional from matches where id = $1`, [bar.next.id]);
    expect(m).toEqual({ status: "done", past: true, provisional: false });
    const next = await g.as<{ next: { id: number } }>("CSK", `select bots_game($1)`, [game]);
    expect(await one(`select starts_at > now() + interval '90 minutes' from matches where id = $1`, [next.next.id])).toBe(true);
    expect(await one(`select max(points) = 2 * max(base) from _scored where game_id = $1 and participant_id = (select id from participants where game_id = $1 and franchise_code = 'CSK')`, [game])).toBe(true);
  });
  it("waits for you: after days away the next match is still to come", async () => {
    await g.q(`select _bot_jump($1, interval '9 days')`, [game]);
    const { next } = await g.as<{ next: { id: number } }>("CSK", `select bots_game($1)`, [game]);
    expect(await one(`select starts_at > now() + interval '90 minutes' from matches where id = $1`, [next.id])).toBe(true);
  });
  it("answers a trade you offer", async () => {
    const [a, b] = await g.q<{ id: string }>(`select id from participants where game_id = $1 and franchise_code in ('CSK', 'KKR') order by franchise_code`, [game]);
    const top = (id: string) => one<number>(`select player_id from ownerships where participant_id = $1 and valid_to is null order by _bot_worth($2, participant_id, player_id) limit 1`, [id, game]);
    const id = await g.as("CSK", `select trade_offer($1, '{}', array[$2::int], 3000)`, [b.id, await top(b.id)], game);
    await g.as("CSK", `select bots_trade($1)`, [game]);
    expect(await one(`select status from trades where id = $1`, [id])).toBe("accepted");
    expect(await one(`select count(*)::int from ownerships where participant_id = $1 and valid_to is null`, [a.id])).toBeGreaterThan(21 - 5);
  });
  it("plays all 74 matches without one wrong point", async () => {
    for (let left = 1; left;) left = (await g.as<{ left: number }>("CSK", `select bots_process($1, 5)`, [game])).left;
    expect(await bugs(run)).toEqual([]);
    expect(await one(`select count(*)::int from matches where game_id = $1 and status = 'scheduled'`, [game])).toBe(0);
    expect(await one(`select count(*)::int from power_cards where game_id = $1`, [game])).toBeGreaterThan(8);
    expect(await one(`select count(*)::int from trades where game_id = $1 and status = 'accepted'`, [game])).toBeGreaterThan(2);
    expect(await g.as("CSK", `select bots_process($1, 5)`, [game])).toMatchObject({ done: [], left: 0 });
  }, 60_000);
  it("notices when something is wrong", async () => {
    const seen = async () => (await g.q<{ p: string }>(`select _bot_problems($1) p`, [game])).map((r) => r.p).join("\n");
    expect(await seen()).toBe("");
    await g.q(`update participants set purse_lakh = purse_lakh + 5 where game_id = $1 and franchise_code = 'KKR'`, [game]);
    expect(await seen()).toMatch(/^KKR has/);
    await g.q(`update participants set purse_lakh = purse_lakh - 5 where game_id = $1 and franchise_code = 'KKR'`, [game]);
    const def = await one<string>(`select pg_get_viewdef('_scored'::regclass)`);
    await g.q(`create or replace view _scored as ${def.replace("2 * COALESCE(c.points, x.calculated)", "3 * COALESCE(c.points, x.calculated)")}`);
    expect(await seen()).toMatch(/The leaderboard gives .* but the matches add up to/);
    await g.q(`create or replace view _scored as ${def}`);
  });
  it("tells a bot off that is let through", async () => {
    await g.q(`select _bot_must_refuse($1, (select id from participants where game_id = $1 and franchise_code = 'GT'), 'A chat message', $q$send_chat('hi', 'main')$q$, array['admin_only'])`, [game]);
    expect(await bugs(run)).toEqual(["A chat message: expected admin_only, but it was allowed"]);
  });
  it("is deleted with everything in it, and nothing else", async () => {
    const others = () => one(`select concat((select count(*) from games where bot_run is null), ':', (select count(*) from participants where game_id = 1), ':', (select count(*) from players))`);
    const before = await others();
    await g.as("CSK", `select bots_delete($1)`, [run]);
    expect(await others()).toBe(before);
    for (const t of ["games where made_by = 'bots'", "matches", "power_cards", "bot_log", "bot_runs", `ownerships where game_id = ${game}`]) expect(await one(`select count(*)::int from ${t}`), t).toBe(0);
  });
});

describe("cleaning up after a test", () => {
  it("goes by the hidden mark, never by the name", async () => {
    const mine = await g.as<number>("CSK", `select owner_create_game('Stress test', 'blue')`), test = await g.as<number>("CSK", `select owner_create_game('Stress test', 'blue')`);
    await g.q(`update games set made_by = 'test' where id = $1`, [test]);
    await g.q(readFileSync("scripts/stress/cleanup.sql", "utf8"));
    expect((await g.q(`select id from games where id in ($1, $2)`, [mine, test])).map((r) => r.id)).toEqual([mine]);
  });
});

describe("the pulse", () => {
  const pulse = () => g.as<string>("RR", `select room_pulse()`);
  it("comes with the room, and changes with chats, squads, purses and the auction", async () => {
    expect((await g.as<{ pulse: string }>("RR", `select room_state()`)).pulse).toBe(await pulse());
    let last = await pulse();
    const p = await g.playerId("Virat Kohli");
    for (const [who, q, a] of [["CSK", `select send_chat('hello')`, []], ["CSK", `select admin_assign_player($1, $2, 100)`, [p, g.pid("RR")]], ["CSK", `select admin_adjust_purse($1, 50, 'x')`, [g.pid("DC")]], ["CSK", `select host_set_timer(20)`, []], ["GT", `select team_send($1, 'psst')`, [g.pid("RR")]]] as const) {
      await g.as(who, q, [...a]);
      const now = await pulse();
      expect(now, q).not.toBe(last);
      last = now;
    }
    await g.as("GT", `select team_send($1, 'not for RR')`, [g.pid("DC")]);
    expect(await pulse()).toBe(last);
  });
});

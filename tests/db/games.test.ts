import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

// In Game 1 everyone plays as usual. In Game 2, KKR's owner plays as GT, and a newcomer ("RR" below) as RCB.
// CSK owns the platform and has no team in Game 2.
let g: Game;
const two = {} as { gt: string; rcb: string };
beforeEach(async () => {
  g = await Game.create();
  const newcomer = randomUUID();
  await g.q(`insert into auth.users (id, email) values ($1, 'new@test')`, [newcomer]);
  await g.q(`update participants set user_id = null where id = $1`, [g.pid("RR")]);
  g.users.set("RR", newcomer);
  const add = async (code: string, user: string) =>
    (await g.q(`insert into participants (game_id, franchise_code, display_name, user_id) values (2, $1, $1, $2) returning id`, [code, user]))[0].id;
  two.gt = await add("GT", g.users.get("KKR")!);
  two.rcb = await add("RCB", newcomer);
});
afterEach(async () => { await g.close(); });

const in2 = <T = any>(t: Team, sql: string, args: unknown[] = []) => g.as<T>(t, sql, args, 2);
const err2 = (t: Team, sql: string, args: unknown[] = []) => g.err(t, sql, args, 2);

describe("the wall between games", () => {
  it("lets nobody into a game they aren't in, whatever game they ask for", async () => {
    const reads = ["room_state()", "chat_feed()", "player_list()", "leaderboard()", "match_list()", "forecast_view()", "auction_recap()", "rulebook()", "admin_game()", "trades_view()", "replacements_view()", "team_chats()", "sets_view()"];
    for (const f of reads) expect(await err2("DC", `select ${f}`), f).toBe("not_a_participant");
    for (const f of ["send_chat('hi')", "host_start_lot()", "admin_open_room('main')", "admin_set_phase('season')", "admin_new_invite(true)"])
      expect(await err2("DC", `select ${f}`), f).toBe("not_a_participant");
    for (const t of ["participants", "ownerships", "lots", "bids", "chat_messages", "purse_ledger", "game_settings", "squad_summary", "marquee_players"])
      expect(await in2<any[]>("DC", `select 1 from ${t}`), t).toHaveLength(0);
    for (const header of ["99", "1; drop table games", "-1", ""])
      expect(await g.as("DC", `select _game()`, []).then(async () => {
        const c = await g.su.connect();
        try {
          await c.query("begin");
          await c.query("set local role authenticated");
          await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [g.users.get("DC"), JSON.stringify({ "x-game": header })]);
          return (await c.query("select _game() g")).rows[0].g;
        } finally { await c.query("rollback"); c.release(); }
      }), header).toBeNull();
  });

  it("keeps players, money, chat and live updates apart", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    // The same person, in the other game, can't touch this lot.
    expect(await err2("KKR", `select place_bid($1, 200)`, [lot])).toBe("lot_not_found");
    expect(await err2("KKR", `select tick($1)`, [lot])).toBe("lot_not_found");
    await g.as("KKR", `select place_bid($1, 200)`, [lot], 1);
    await g.as("CSK", `select host_hammer()`, [], 1);
    expect(await in2("KKR", `select room_state()`)).toMatchObject({ lot: null, squads: [{ franchise_code: "GT", squad_count: 0, purse_lakh: 12000 }, { franchise_code: "RCB" }] });
    // The same player can be sold in the other game too.
    await in2("CSK", `select admin_assign_player($1, $2, 900)`, [await g.playerId("Ben Stokes"), two.rcb]);
    expect((await g.q(`select game_id, price_lakh from ownerships order by game_id`))).toEqual([{ game_id: 1, price_lakh: 200 }, { game_id: 2, price_lakh: 900 }]);
    expect(await g.err("CSK", `select admin_assign_player($1, $2, 900)`, [await g.playerId("Rohit Sharma"), two.rcb], 1)).not.toBeNull(); // team of another game

    await in2("RR", `select send_chat('only game 2')`);
    expect(await g.as<any[]>("DC", `select chat_feed()`)).toHaveLength(0);
    expect(await in2<any[]>("KKR", `select chat_feed()`)).toHaveLength(1);
    const topics = await g.q(`select distinct topic from realtime.messages order by 1`);
    expect(topics.map((t) => t.topic)).toEqual(["auction:1", "auction:2"]);
    const hears = async (t: Team, topic: string) => g.as(t, `select _may_listen($1)`, [topic]);
    expect([await hears("DC", "auction:1"), await hears("DC", "auction:2"), await hears("RR", "auction:2"), await hears("RR", "auction:1"), await hears("CSK", "auction:2")]).toEqual([true, false, true, false, true]);
  });

  it("resets only the game it is told to", async () => {
    await in2("CSK", `select admin_assign_player($1, $2, 900)`, [await g.playerId("Ben Stokes"), two.rcb]);
    await g.as("CSK", `select admin_load_results($1)`, [JSON.stringify([{ player_id: await g.playerId("Ben Stokes"), team: "DC", price_lakh: 500 }])], 1);
    expect((await g.q(`select game_id, price_lakh from ownerships order by game_id`))).toEqual([{ game_id: 1, price_lakh: 500 }, { game_id: 2, price_lakh: 900 }]);
    expect((await g.q(`select phase from game_settings order by game_id`)).map((r) => r.phase)).toEqual(["season", "setup"]);
    expect((await g.q(`select purse_lakh from participants where id = $1`, [two.rcb]))[0].purse_lakh).toBe(11100);
  });

  it("scores one match for both games, with cards and corrections counting only in their own", async () => {
    const kohli = await g.playerId("Virat Kohli");
    for (const [game, team] of [[1, g.pid("DC")], [2, two.rcb]] as const) {
      await g.as("CSK", `select admin_assign_player($1, $2, 1000)`, [kohli, team], game);
    }
    await g.q(`update ownerships set valid_from = '2026-12-01' where true`);
    await g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify([{ match_no: 1, home: "RCB", away: "SRH", starts_at: "2027-03-27T19:30:00+05:30" }])]);
    await in2("RR", `select declare_power(1, 'surge')`);
    await in2("KKR", `select declare_power(1, 'kill', $1)`, [kohli]);
    await g.q(`update auction_state set open_room = null where game_id = 1`); // Game 1's season is on too
    expect(await g.err("KKR", `select declare_power(1, 'kill', $1)`, [kohli], 1)).toBeNull(); // free in Game 1, by the same person
    await g.q(`delete from power_cards where kind = 'kill' and game_id = 1`);
    await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: "c", date: "2027-03-27", teams: ["RCB", "SRH"], abandoned: false, players: [{ player_id: kohli, points: 100 }] }])]);
    await g.as("CSK", `select admin_correct_points(1, $1, 110)`, [kohli], 1);
    const of = async (game: number, pid: string) => (await g.as("CSK", `select leaderboard()`, [], game)).rows.find((r: any) => r.participant_id === pid).points;
    expect(await of(1, g.pid("DC"))).toBe(110);
    expect(await of(2, two.rcb)).toBe(0); // killed there
    expect((await in2("RR", `select match_detail(1)`))[0]).toMatchObject({ base: 100, killed: true, corrected: false });
    expect((await g.as("CSK", `select leaderboard()`, [], 2)).rows).toHaveLength(2);
  });

  it("makes admins of one game nobody in another", async () => {
    await g.q(`update participants set is_admin = true where id in ($1, $2)`, [g.pid("SRH"), two.gt]);
    await g.as("SRH", `select admin_set_phase('auction')`, [], 1);
    expect(await err2("SRH", `select admin_set_phase('auction')`)).toBe("not_a_participant");
    await in2("KKR", `select admin_set_phase('auction')`); // admin of Game 2 only
    expect(await g.err("KKR", `select admin_set_phase('auction')`, [], 1)).toBe("admin_only");
    for (const f of ["admin_load_fixtures('[]')", "admin_set_abandoned(1, true)", "admin_link_player('x', 1)", "owner_create_game('x', 'blue')", `owner_set_admin('${two.gt}', true)`, "admin_load_forecast('{}')"])
      expect(await err2("KKR", `select ${f}`), f).toBe("owner_only");
    expect(await err2("KKR", `select admin_remove_team($1)`, [g.pid("DC")])).toBe("participant_not_found");
    expect(await err2("KKR", `select admin_free_team($1)`, [g.pid("DC")])).toBe("participant_not_found");
  });

  it("runs every rule behind the wall unless it is on the short list that must see all games", async () => {
    const outside = await g.q(`select proname from pg_proc p where pronamespace = 'public'::regnamespace and prosecdef
      and prorettype <> 'trigger'::regtype and pg_get_userbyid(proowner) <> 'game_rules' order by 1`);
    expect(outside.map((r) => r.proname)).toEqual(["_add_backup_key", "_add_score_key", "_game", "_is_owner", "_matches_of", "_may_listen", "_require_score_key", "_uid", "admin_fixtures", "admin_link_player", "admin_load_fixtures", "admin_not_played", "admin_score_log", "admin_set_abandoned", "admin_undo_fixtures",
      "admin_upsert_participant", "ask_to_join", "backup_export", "backup_status", "bots_delete", "bots_game", "bots_go", "bots_log", "bots_note", "bots_play_on", "bots_process", "bots_season", "bots_start", "bots_stop", "bots_trade", "bots_view", "delete_my_account", "game_header", "health_check", "home", "invite_info", "is_participant", "owner_create_game", "owner_delete_game", "owner_set_backup_lock", "reviews", "save_review", "scores_import", "scores_players", "scores_provisional", "scores_run"]);
    const open = await g.q(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`);
    expect(open).toEqual([]);
    const [r] = await g.q(`select rolbypassrls, rolsuper, rolcanlogin from pg_roles where rolname = 'game_rules'`);
    expect(r).toEqual({ rolbypassrls: false, rolsuper: false, rolcanlogin: false });
  });
});

describe("the platform owner", () => {
  it("deletes a game with everything in it, and nothing of the others", async () => {
    const id = await g.as<number>("CSK", `select owner_create_game('Test', 'green')`);
    await g.q(`update participants p set user_id = u.id from auth.users u where p.game_id = $1 and u.email = lower(p.franchise_code) || '@test'`, [id]);
    await g.q(`update participants set user_id = $2 where game_id = $1 and franchise_code = 'RR'`, [id, g.users.get("RR")]);
    const team = async (t: Team) => (await g.q(`select id from participants where game_id = $1 and franchise_code = $2`, [id, t]))[0].id;
    const pool = (await g.q(`select id from players where not is_overseas order by id limit 40`)).map((r) => r.id);
    const squad = (from: number) => ({ players: pool.slice(from, from + 19).map((player_id) => ({ player_id, price_lakh: 100 })) });
    await g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams: { RR: squad(0), GT: squad(19) } })], id);
    await g.as("GT", `select trade_answer($1, true)`, [await g.as("RR", `select trade_offer($1, $2, $3)`, [await team("GT"), [pool[0]], [pool[19]]], id)], id);
    await g.as("RR", `select replacement_ask($1, $2)`, [pool[1], pool[39]], id);
    await g.as("RR", `select team_send($1, 'hi')`, [await team("GT")], id);
    await g.as("RR", `select send_chat('hi')`, [], id);
    await g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify([{ match_no: 9, home: "RCB", away: "SRH", starts_at: "2027-03-27T19:30:00+05:30" }])], id);
    await g.as("RR", `select declare_power($1, 'surge')`, [(await g.q(`select id from matches where match_no = 9`))[0].id], id);
    const counts = async () => g.q(`select (select count(*) from participants where game_id <> $1)::int p, (select count(*) from ownerships where game_id <> $1)::int o, (select count(*) from players)::int pl, (select count(*) from matches)::int m`, [id]);
    const before = await counts();
    expect(await g.err("RR", `select owner_delete_game($1, 'Test')`, [id], id)).toBe("owner_only");
    expect(await g.err("CSK", `select owner_delete_game($1, 'Tset')`, [id], id)).toBe("wrong_name");
    await g.as("CSK", `select owner_delete_game($1, ' test ')`, [id], id);
    expect(await counts()).toEqual(before);
    for (const { table_name: t } of await g.q(`select table_name from information_schema.columns c join information_schema.tables x using (table_schema, table_name) where table_schema = 'public' and column_name = 'game_id' and table_type = 'BASE TABLE'`))
      expect(await g.q(`select 1 from ${t} where game_id = $1`, [id]), t).toEqual([]);
  });

  it("manages a game without having a team in it, but can't bid, chat or play cards there", async () => {
    await in2("CSK", `select admin_set_marquee($1)`, [[await g.playerId("Rishabh Pant")]]);
    await in2("CSK", `select admin_build_sets(50, null, 'marquee')`);
    await in2("CSK", `select admin_open_room('marquee')`);
    const lot = await in2("CSK", `select host_start_lot()`);
    expect(await err2("CSK", `select place_bid($1, 200)`, [lot.id])).toBe("no_team");
    expect(await err2("CSK", `select declare_power(1, 'surge')`)).toBe("no_team");
    await in2("RR", `select place_bid($1, 200)`, [lot.id]);
  });

  it("creates games that work straight away", async () => {
    const id = await g.as("CSK", `select owner_create_game('Office', 'green')`);
    const s = await g.as("CSK", `select room_state()`, [], id);
    expect(s).toMatchObject({ phase: "setup", open_room: null, squads: [] });
    expect(s.steps).toHaveLength(3);
  });
});

describe("home", () => {
  it("lists only your own games, with your team and rank", async () => {
    const kkr = await g.as("KKR", `select home()`);
    expect(kkr.games.map((x: any) => [x.name, x.colour, x.team, x.rank, x.is_admin])).toEqual([["Game 1", "yellow", "KKR", null, false], ["Game 2", "blue", "GT", null, false]]);
    expect(kkr.is_owner).toBe(false);
    expect((await g.as("DC", `select home()`)).games).toHaveLength(1);
    expect((await g.as("CSK", `select home()`)).games.map((x: any) => x.team)).toEqual(["CSK", null]);
    expect(await g.as("DC", `select game_header(2)`)).toBeNull();
    expect(await g.as("KKR", `select game_header(2)`)).toMatchObject({ name: "Game 2", team: "GT", is_admin: false });
  });

  it("shows ranks from each game and who plays next", async () => {
    const kohli = await g.playerId("Virat Kohli");
    await g.as("CSK", `select admin_assign_player($1, $2, 1000)`, [kohli, g.pid("KKR")], 1);
    await g.q(`update ownerships set valid_from = '2026-01-01' where true`);
    await g.q(`insert into matches (home, away, starts_at) values ('RCB', 'SRH', now() + interval '2 days')`);
    await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: "c", date: "2026-12-10", teams: ["RCB", "GT"], abandoned: false, players: [{ player_id: kohli, points: 80 }] }])]);
    const h = await g.as("KKR", `select home()`);
    expect(h.games[0]).toMatchObject({ rank: 1, points: 80, playing_next: ["Virat Kohli"] });
    expect(h.games[1]).toMatchObject({ rank: 1, points: 0, playing_next: [] });
    expect(h.next_match).toMatchObject({ home: "RCB", away: "SRH" });
    expect((await g.as("DC", `select home()`)).games[0].rank).toBe(2);
  });
});

describe("joining by invite", () => {
  const code = async () => await in2("CSK", `select admin_new_invite(true)`);
  const stranger = async () => {
    const id = randomUUID();
    await g.q(`insert into auth.users (id, email) values ($1, 'Friend@Example.com')`, [id]);
    g.users.set("MI", id);
  };

  it("needs an admin's yes, then gives exactly that team", async () => {
    await stranger();
    await in2("CSK", `select admin_add_team('PBKS')`);
    const c = await code();
    expect(await g.as("MI", `select invite_info($1)`, [c])).toMatchObject({ name: "Game 2", free: ["PBKS"], member: false, asked: null });
    await g.as("MI", `select ask_to_join($1, 'PBKS', ' Arjun ')`, [c]);
    expect((await g.as("MI", `select home()`))).toMatchObject({ games: [], waiting: [{ game: "Game 2", code: "PBKS" }] });
    expect(await err2("MI", `select room_state()`)).toBe("not_a_participant");
    const admin = await in2("CSK", `select admin_game()`);
    expect(admin.requests).toMatchObject([{ email: "friend@example.com", display_name: "Arjun", code: "PBKS" }]);
    expect((await g.as("CSK", `select home()`)).games.map((x: any) => x.requests)).toEqual([0, 1]);
    expect(await err2("KKR", `select admin_decide_request($1, true)`, [admin.requests[0].id])).toBe("admin_only");
    await in2("CSK", `select admin_decide_request($1, true)`, [admin.requests[0].id]);
    expect((await in2("MI", `select game_header(2)`)).team).toBe("PBKS");
    expect(await err2("CSK", `select admin_decide_request($1, true)`, [admin.requests[0].id])).toBe("already_changed");
  });

  it("gives a team to one person even if two were asked for it", async () => {
    await in2("CSK", `select admin_add_team('PBKS')`);
    const c = await code();
    for (const t of ["DC", "SRH"] as const) await g.as(t, `select ask_to_join($1, 'PBKS', 'x')`, [c]);
    const [a, b] = (await in2("CSK", `select admin_game()`)).requests;
    await in2("CSK", `select admin_decide_request($1, true)`, [a.id]);
    expect(await err2("CSK", `select admin_decide_request($1, true)`, [b.id])).toBe("team_taken");
    await in2("CSK", `select admin_decide_request($1, false)`, [b.id]);
  });

  it("refuses closed links, taken teams, members and people who aren't signed in", async () => {
    await stranger();
    await in2("CSK", `select admin_add_team('PBKS')`);
    const old = await code();
    const c = await code();
    expect(await g.as("MI", `select invite_info($1)`, [old])).toBeNull();
    expect(await g.err("MI", `select ask_to_join($1, 'PBKS', 'x')`, [old])).toBe("invite_closed");
    expect(await g.err("MI", `select ask_to_join($1, 'GT', 'x')`, [c])).toBe("team_taken");
    expect(await g.err("KKR", `select ask_to_join($1, 'PBKS', 'x')`, [c])).toBe("already_in_game");
    await in2("CSK", `select admin_new_invite(false)`);
    expect(await g.err("MI", `select ask_to_join($1, 'PBKS', 'x')`, [c])).toBe("invite_closed");
    expect(await g.err("DC", `select * from join_requests`)).toContain("permission denied");
    expect(await g.err("DC", `select * from games`)).toContain("permission denied");
  });

  it("lets a team be freed and given to someone else, keeping its players", async () => {
    await in2("CSK", `select admin_assign_player($1, $2, 900)`, [await g.playerId("Ben Stokes"), two.rcb]);
    expect(await err2("CSK", `select admin_remove_team($1)`, [two.rcb])).toBe("team_taken");
    await in2("CSK", `select admin_free_team($1)`, [two.rcb]);
    expect(await err2("RR", `select room_state()`)).toBe("not_a_participant");
    expect(await err2("CSK", `select admin_remove_team($1)`, [two.rcb])).toBe("team_in_use");
    expect((await in2("CSK", `select admin_game()`)).teams.find((t: any) => t.code === "RCB")).toMatchObject({ taken: false, players: 1 });
  });
});

describe("marquee and main rooms", () => {
  const marquee = ["Rishabh Pant", "Mohammed Shami"];
  beforeEach(async () => {
    await in2("CSK", `select admin_set_marquee($1)`, [await Promise.all(marquee.map((n) => g.playerId(n)))]);
  });
  const build = async () => {
    expect(await in2("CSK", `select admin_build_sets(50, 's', 'marquee')`)).toBe(2);
    expect(await in2("CSK", `select admin_build_sets(50, 's', 'main')`)).toBe(247);
  };

  it("open in any order, one at a time, and each sells only its own players", async () => {
    await build();
    expect(await err2("CSK", `select host_start_lot()`)).toBe("room_closed");
    await in2("CSK", `select admin_open_room('main')`); // main first
    const m = await in2("CSK", `select host_start_lot()`);
    expect(await err2("CSK", `select admin_open_room('marquee')`)).toBe("lot_in_progress");
    await in2("RR", `select place_bid($1, $2)`, [m.id, m.base_lakh]);
    await in2("CSK", `select host_hammer()`);
    await in2("CSK", `select admin_open_room('marquee')`);
    expect(await g.q(`select topic from realtime.messages where event = 'room' and payload ->> 'changed' = 'auction_state' and topic = 'auction:2'`)).toHaveLength(2);
    const s = await in2("RR", `select room_state()`);
    expect(s).toMatchObject({ open_room: "marquee", lot: null, phase: "auction", rooms: { marquee: { total: 2, left: 2 }, main: { total: 247, left: 246 } } });
    expect(s.next.map((n: any) => n.name).sort()).toEqual([...marquee].sort());
    const [other] = await g.q(`select l.id from lots l join auction_sets x on x.id = l.set_id where x.room = 'main' and l.status = 'queued' limit 1`);
    expect(await err2("CSK", `select host_start_lot($1)`, [other.id])).toBe("other_room");
    const q = await in2("CSK", `select host_start_lot()`);
    await in2("RR", `select place_bid($1, 200)`, [q.id]);
    await in2("CSK", `select host_hammer()`);
    const recap = await in2<any[]>("KKR", `select auction_recap()`);
    expect(recap.map((r) => r.via).sort()).toEqual(["auction", "marquee"]);
  });

  it("offers RTM in the main room too, for a marquee player who came back unsold", async () => {
    await build();
    await in2("CSK", `select admin_set_rtm_cards($1, 2)`, [two.gt]);
    await g.q(`update participants set franchise_code = 'LSG' where id = $1`, [two.gt]);
    const [shami] = await g.q(`select ipl_team from players where name = 'Mohammed Shami'`);
    await g.q(`update participants set franchise_code = $2 where id = $1`, [two.gt, shami.ipl_team]);
    await in2("CSK", `select admin_open_room('marquee')`);
    const start = async () => {
      const [l] = await g.q(`select l.id from lots l join players p on p.id = l.player_id where p.name = 'Mohammed Shami' and l.status = 'queued'`);
      return (await in2("CSK", `select host_start_lot($1)`, [l.id])).id;
    };
    const lot = await start();
    await in2("CSK", `select host_hammer()`); // unsold in the marquee room
    await in2("CSK", `select admin_open_room('main')`);
    expect(await in2("CSK", `select admin_add_unsold_set()`)).toBe(1);
    const again = await start();
    expect(again).not.toBe(lot);
    await in2("RR", `select place_bid($1, 200)`, [again]);
    await in2("CSK", `select host_hammer()`);
    expect(await g.lot(again)).toMatchObject({ status: "rtm_offer", rtm_holder_id: two.gt });
    await in2("CSK", `select rtm_respond(true)`).catch(() => null); // not his team
    await in2("KKR", `select rtm_respond(false)`);
    expect(await g.lot(again)).toMatchObject({ status: "sold", sold_via: "auction" });
  });

  it("won't rebuild a room that has started, or change the marquee list once anyone has been up", async () => {
    await build();
    await in2("CSK", `select admin_open_room('main')`);
    await in2("CSK", `select host_start_lot()`);
    expect(await err2("CSK", `select admin_build_sets(50)`)).toBe("auction_already_started");
    await in2("CSK", `select admin_build_sets(1, 's', 'marquee')`); // the other room is still untouched
    expect(await err2("CSK", `select admin_set_marquee('{}')`)).toBe("marquee_started");
  });
});

describe("chats", () => {
  it("keeps the main chat for good and forgets the auction chat after six hours", async () => {
    for (const r of ["main", "auction"]) await g.as("DC", `select send_chat('old', $1)`, [r]);
    await g.q(`update chat_messages set created_at = now() - interval '7 hours' where true`);
    await g.as("DC", `select send_chat('new', 'auction')`);
    const bodies = async (r: string) => (await g.as<any[]>("GT", `select chat_feed($1)`, [r])).map((x) => x.body);
    expect(await bodies("main")).toEqual(["old"]);
    expect(await bodies("auction")).toEqual(["new"]);
    expect(await g.q(`select 1 from chat_messages where body = 'old' and room = 'auction'`)).toHaveLength(0); // really gone
    expect(await g.err("DC", `select send_chat('x', 'secret')`)).toMatch(/invalid_room/);
  });

  it("has a rulebook per game that only its admins can change", async () => {
    await in2("CSK", `select admin_save_rulebook('Be nice')`);
    expect(await in2("RR", `select rulebook()`)).toBe("Be nice");
    expect(await g.as("DC", `select rulebook()`)).not.toBe("Be nice");
    expect(await err2("RR", `select admin_save_rulebook('x')`)).toBe("admin_only");
  });
});

import { appendFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Game, TEAMS, type Team } from "./harness";

// Everyone taps everything, in a random but repeatable order, also things the screens wouldn't offer. After every step
// the books must be right, every page must open, and at any moment there must be a way to finish and trade.
// More games than CI plays: SEEDS=1-200 STEPS=600 npx vitest run -c vitest.db.config.ts tests/db/anything.test.ts
const [from, to] = (process.env.SEEDS ?? "1-6").split("-").map(Number);
const STEPS = Number(process.env.STEPS ?? 250);
const LOG = process.env.CODES_FILE;

const BOOKS = `select
  (select count(*) from participants p where p.game_id = $1 and (purse_lakh < 0 or purse_lakh <> (select starting_purse_lakh from game_settings s where s.game_id = $1) + (select coalesce(sum(delta_lakh), 0) from purse_ledger l where l.participant_id = p.id)))::int "wrong purse",
  (select count(*) from (select 1 from ownerships where game_id = $1 and valid_to is null group by player_id having count(*) > 1) x)::int "two owners",
  (select count(*) from ownerships a join ownerships b on a.game_id = b.game_id and a.player_id = b.player_id and a.id < b.id
     and tstzrange(a.valid_from, a.valid_to) && tstzrange(b.valid_from, b.valid_to) where a.game_id = $1)::int "two owners at one time",
  (select count(*) from (select 1 from ownerships where game_id = $1 and valid_to is null group by participant_id having count(*) > 25) x)::int "over 25",
  (select count(*) from (select 1 from ownerships o join players p on p.id = o.player_id where o.game_id = $1 and o.valid_to is null and p.is_overseas group by participant_id having count(*) > 8) x)::int "over 8 overseas",
  (select count(*) from (select 1 from ownerships o join players p on p.id = o.player_id where o.game_id = $1 and o.valid_to is null and o.acquired_via in ('retained', 'rtm')
     group by participant_id having count(*) > 6 or count(*) filter (where is_capped) > 5 or count(*) filter (where not is_capped) > 2) x)::int "over the retention limits",
  (select greatest(0, count(*) - 1) from lots where game_id = $1 and status not in ('queued', 'sold', 'unsold'))::int "two players up",
  (select count(*) from lots l join auction_sets s on s.id = l.set_id join auction_state a on a.game_id = l.game_id where l.game_id = $1 and l.status not in ('queued', 'sold', 'unsold')
     and (a.current_lot_id is distinct from l.id or a.open_room is distinct from s.room))::int "up in a closed room",
  (select count(*) from lots l join ownerships o on o.game_id = l.game_id and o.player_id = l.player_id and o.valid_to is null where l.game_id = $1 and l.status = 'queued')::int "owned but still to come",
  (select count(*) from (select 1 from lots where game_id = $1 and status = 'queued' group by player_id having count(*) > 1) x)::int "to come twice",
  (select count(*) from participants p join ownerships o on o.participant_id = p.id and o.valid_to is null where p.game_id = $1 and p.out_at is not null)::int "out with players",
  (select count(*) from participants where game_id = $1 and rtm_cards not between 0 and 6)::int "wrong RTM cards",
  (select count(*) from ownerships where game_id <> $1)::int "touched another game"`;
const PAGES = ["room_state()", "player_list()", "sets_view()", "trades_view()", "replacements_view()", "auction_recap()", "leaderboard()", "match_list()", "forecast_view()", "rulebook()", "home()", "team_chats()", "chat_feed('main')"];
const ADMIN_PAGES = ["admin_game()", "admin_export()", "admin_fixtures()"];

for (let seed = from; seed <= to; seed++) it.concurrent(`anything goes, game ${seed}`, async () => {
  let r = (seed * 7919 + 13) % 2147483647;
  const rand = (n: number) => (r = (r * 48271) % 2147483647) % n;
  const pick = <T>(a: readonly T[]): T => a[rand(a.length)];
  const g = await Game.create(false);
  const did: string[] = [];
  try {
    const id = await g.as<number>("CSK", `select owner_create_game('Anything', 'green')`);
    await g.q(`update participants p set user_id = u.id, is_admin = franchise_code in ('CSK', 'SRH') from auth.users u where p.game_id = $1 and u.email = lower(franchise_code) || '@test'`, [id]);
    const empty = rand(3); // some teams have nobody
    await g.q(`update participants set user_id = null where game_id = $1 and franchise_code = any($2)`, [id, ["DC", "MI"].slice(0, empty)]);
    const pid = Object.fromEntries((await g.q(`select franchise_code c, id from participants where game_id = $1`, [id])).map((x) => [x.c, x.id])) as Record<Team, string>;
    const people = TEAMS.filter((t) => !["DC", "MI"].slice(0, empty).includes(t));
    const players = (await g.q(`select id, ipl_team, is_capped from players order by id`)) as { id: number; ipl_team: string; is_capped: boolean }[];
    const any = () => pick(players).id;
    const of = async (t: Team) => (await g.q(`select player_id from ownerships where participant_id = $1 and valid_to is null order by 1`, [pid[t]])).map((x) => x.player_id as number);
    const up = async () => (await g.q(`select l.*, (select franchise_code from participants where id = l.leader_id) leader, (select franchise_code from participants where id = l.rtm_holder_id) holder from lots l where game_id = $1 and status not in ('queued', 'sold', 'unsold')`, [id]))[0];
    const last = async (table: string) => (await g.q(`select max(id) id from ${table} where game_id = $1`, [id]))[0].id;
    let match = 0;

    const call = async (who: Team, sql: string, args: unknown[] = []) => {
      did.push(`${who} ${sql} ${JSON.stringify(args).slice(0, 160)}`);
      try { await g.as(who, `select ${sql}`, args, id); return true; } catch (e) {
        const x = e as Error & { code?: string };
        did[did.length - 1] += ` -> ${x.message}`;
        if (LOG) appendFileSync(LOG, `${sql.split("(")[0]} ${x.message}\n`);
        // Every refusal is one we thought of. Anything else is a bug.
        expect(`${x.code} ${x.message}`, "an unexpected error").toMatch(/^P0001 [a-z_]+$/);
        return false;
      }
    };
    const admin = (): Team => (rand(4) ? "CSK" : "SRH");
    const steps: [number, () => Promise<unknown>][] = [
      [5, async () => { const t = pick(people), own = players.filter((p) => p.ipl_team === t); return call(t, "keep_players($1)", [Array.from({ length: rand(7) }, () => pick(rand(12) ? own : players).id)]); }],
      [2, async () => { const t = pick(TEAMS), own = players.filter((p) => p.ipl_team === t); const ids = Array.from({ length: rand(5) }, () => pick(own).id); return call(admin(), "admin_record_retentions($1, $2, $3)", [pid[t], ids, rand(2) ? null : ids.map(() => pick([null, 100, 5000, -5]))]); }],
      [2, () => call(admin(), "admin_make_sets($1)", [pick([1, 3, 5, 8, 0, 99, null])])],
      [1, () => call(admin(), "admin_set_marquee($1)", [Array.from({ length: rand(9) }, any)])],
      [6, () => call(admin(), "admin_open_room($1)", [pick(["marquee", "main", "main", null, "attic"])])],
      [22, () => call(admin(), "host_start_lot()")],
      [40, async () => { const l = await up(); const t = pick(people); return call(t, "place_bid($1, $2)", [l?.id ?? 1, rand(15) ? (l ? (l.current_lakh ?? l.base_lakh) + (l.current_lakh ? pick([50, 50, 100, 325, 2500]) : 0) : 100) : pick([-1, 0, 1, 99999, null])]); }],
      [14, async () => call(admin(), "host_hammer()")],
      [3, () => call(admin(), "host_pause()")], [5, () => call(admin(), "host_resume()")],
      [1, () => call(admin(), "host_set_timer($1)", [pick([10, 30, 7])])],
      [6, () => call(admin(), "admin_undo_last()")],
      [14, async () => { const l = await up(); return call((rand(6) ? l?.holder : null) ?? pick(people), rand(2) ? "rtm_respond($1)" : "rtm_decide($1)", [rand(3) > 0]); }],
      [8, async () => { const l = await up(); return call((rand(6) ? l?.leader : null) ?? pick(people), "rtm_raise($1)", [pick([null, (l?.current_lakh ?? 0) + 100, 1, 11000])]); }],
      [5, async () => { const l = await up(); if (l) { await g.q(`update lots set deadline = clock_timestamp() - interval '1 ms' where id = $1 and deadline is not null`, [l.id]); return call(pick(people), "tick($1)", [l.id]); } }],
      [2, () => call(admin(), "admin_add_unsold_set()")],
      [2, () => call(admin(), "admin_finish_auction()")],
      [1, () => call(admin(), "admin_clear_auction($1)", [pick(["YES", "yes", "no"])])],
      [1, () => call(admin(), "admin_restore_squads()")],
      [1, () => call(admin(), "admin_disqualify($1)", [pid[pick(TEAMS)]])], [2, () => call(admin(), "admin_undo_disqualify($1)", [pid[pick(TEAMS)]])],
      [1, async () => { // squads from a file, sometimes with somebody else's player
        const pool = [...players].sort(() => rand(3) - 1), t = [pick(TEAMS), pick(TEAMS)];
        return call(admin(), "admin_load_squads($1)", [JSON.stringify({ teams: Object.fromEntries(t.map((c, i) => [c, { players: pool.slice(i * 20, i * 20 + 12 + rand(9)).map((p) => ({ player_id: p.id, price_lakh: 100 + rand(400), via: pick(["auction", "marquee"]) })) }])) })]);
      }],
      [16, async () => { const a = pick(people), b = pick(people), [x, y] = [await of(a), await of(b)]; const some = (l: number[]) => Array.from({ length: Math.min(l.length, rand(3)) }, () => pick(rand(25) ? l : [any()]));
        return call(a, "trade_offer($1, $2, $3, $4, $5)", [pid[b], some(x), some(y), pick([0, 0, 50, 300, -1]), pick([0, 0, 0, 200])]); }],
      [20, async () => { const [t] = await g.q(`select t.id, (select franchise_code from participants where id = t.to_id) c from trades t where game_id = $1 and status = 'open' order by random() limit 1`, [id]); return t && call(rand(8) ? t.c : pick(people), "trade_answer($1, $2)", [t.id, rand(4) > 0]); }],
      [2, async () => call(pick(people), "trade_withdraw($1)", [await last("trades")])],
      [3, async () => { const n = await last("trades"); return call(admin(), "admin_reverse_trade($1)", [n && n - rand(3)]); }],
      [5, async () => { const t = pick(people), l = await of(t); return call(t, "replacement_ask($1, $2)", [l.length ? pick(l) : any(), any()]); }],
      [5, async () => call(admin(), "admin_decide_replacement($1, $2)", [await last("replacements"), rand(3) > 0])],
      [2, async () => call(admin(), "admin_reverse_replacement($1)", [await last("replacements")])],
      [1, async () => call(pick(people), "replacement_withdraw($1)", [await last("replacements")])],
      [3, async () => call(pick(people), "declare_power($1, $2, $3)", [(await g.q(`select max(id) id from matches`))[0].id, pick(["surge", "kill", "nuke"]), pick([null, any()])])],
      [1, () => { match++; return call("CSK", "admin_load_fixtures($1)", [JSON.stringify([{ match_no: match, home: pick(TEAMS), away: pick(TEAMS), starts_at: new Date(Date.now() + (rand(20) - 3) * 864e5).toISOString() }])]); }],
      [1, () => call("CSK", "admin_undo_fixtures()")],
      [1, () => call(pick(people), "season_check()")],
      [1, async () => { if (did.length < STEPS * 0.6) return; match++; did.push("scores come in"); // the job, not a person
        const [a, b] = [pick(TEAMS), pick(TEAMS)]; if (a === b) return;
        await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: `m${match}`, date: new Date(Date.now() - rand(5) * 864e5).toISOString().slice(0, 10), teams: [a, b], abandoned: rand(5) === 0, players: [...new Set(Array.from({ length: 15 }, any))].map((player_id) => ({ player_id, points: rand(140) - 10 })) }])]); }],
      [2, async () => { did.push("a week goes by");
        for (const c of ["ownerships valid_from valid_to", "trades created_at ends_at answered_at counts_from", "replacements created_at decided_at", "matches starts_at", "chat_messages created_at", "team_messages created_at"]) {
          const [t, ...cols] = c.split(" ");
          await g.q(`update ${t} set ${cols.map((x) => `${x} = ${x} - interval '7 days'`).join(", ")}`);
        } }],
      [2, () => call(pick(people), "send_chat($1, $2)", [pick(["hi", "", "x".repeat(3000), null]), pick(["main", "auction", "attic"])])],
      [2, () => call(pick(people), "team_send($1, $2)", [pid[pick(TEAMS)], "hi"])],
      [1, () => call(pick(people), "ask_to_leave($1)", [rand(2) > 0])],
      [1, () => call(pick(people), pick(["host_start_lot()", "host_hammer()", "admin_finish_auction()", "admin_clear_auction('YES')", "admin_undo_last()", "admin_disqualify('" + pid.RR + "')"]))],
    ];
    // A third of the games start at the beginning, a third in the auction, and a third with full squads and trades.
    const start = seed % 3;
    if (start === 1) await call("CSK", "admin_open_room($1)", [pick(["marquee", "main"])]);
    if (start === 2) {
      const pool = players.map((p) => ({ p, k: rand(1e6) })).sort((a, b) => a.k - b.k).map((x) => x.p);
      const abroad = new Set((await g.q(`select id from players where is_overseas`)).map((x) => x.id));
      const home = pool.filter((p) => !abroad.has(p.id)), away = pool.filter((p) => abroad.has(p.id));
      const squad = () => [...home.splice(0, 9 + rand(6)), ...away.splice(0, 5 + rand(4))].map((p) => ({ player_id: p.id, price_lakh: 30 + rand(470) }));
      await call("CSK", "admin_load_squads($1)", [JSON.stringify({ teams: Object.fromEntries(people.map((t) => [t, { players: squad() }])) })]);
      expect(await g.as("RR", `select room_state() ->> 'phase'`, [], id)).toBe("season");
    }
    const total = steps.reduce((n, s) => n + s[0], 0);
    const one = () => { let n = rand(total); for (const [w, f] of steps) if ((n -= w) < 0) return f(); };
    const sound = async () => {
      const [b] = await g.q(BOOKS, [id]);
      expect(Object.entries(b).filter(([, n]) => n !== 0), "the books").toEqual([]);
    };
    for (let i = 0; i < STEPS; i++) {
      await one();
      await sound();
      if (i % 12 === 0) {
        for (const p of PAGES) await g.as(pick(people), `select ${p}`, [], id);
        for (const p of ADMIN_PAGES) await g.as("CSK", `select ${p}`, [], id);
        await g.q(`select health_check()`);
      }
    }
    // Wherever it ended: an admin can finish, and then two teams with players can trade.
    const state = () => g.as<any>("RR", `select room_state()`, [], id);
    if ((await state()).phase === "auction") {
      expect(await call("CSK", "admin_finish_auction()"), "the auction can be finished").toBe(true);
      expect((await state()).phase).not.toBe("auction");
    }
    if ((await state()).phase === "season") {
      const outs = (await state()).out as string[];
      const able: Team[] = []; for (const t of people) if (!outs.includes(pid[t]) && (await of(t)).length) able.push(t);
      const [a, b] = able;
      if (b) {
        await g.q(`update trades set status = 'withdrawn' where game_id = $1 and status = 'open'`, [id]);
        const [x, y] = [(await of(a))[0], (await of(b))[0]];
        const e = await g.err(a, `select trade_offer($1, $2, $3)`, [pid[b], [x], [y]], id);
        expect([null, "not_enough_money", "too_many_overseas", "squad_overseas", "overseas_full"], "a trade is possible").toContain(e);
      }
    }
    await sound();
  } catch (e) {
    (e as Error).message = `game ${seed}, after:\n${did.slice(-14).join("\n")}\n\n${(e as Error).message}`;
    throw e;
  } finally { await g.close(); }
}, 180_000);

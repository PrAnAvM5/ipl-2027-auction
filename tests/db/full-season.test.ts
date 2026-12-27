import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { Game, TEAMS, type Team } from "./harness";

let g: Game;
afterEach(async () => { await g.close(); });

/** Random, but the same every time for the same seed, so a failure can be replayed. */
function dice(seed: number) {
  let s = seed;
  return (n: number) => { s = (s * 1664525 + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

it.each([1, 2, 3])("a whole game played by bots, from empty to the leaderboard (seed %i)", async (seed) => {
  const d = dice(seed);
  g = await Game.create();
  const id = await g.as<number>("CSK", `select owner_create_game($1, 'violet')`, [`Bots ${seed}`]);
  const at = <T = any>(t: Team, sql: string, p: unknown[] = []) => g.as<T>(t, sql, p, id);
  const teams = TEAMS.filter((t) => t !== "DC" && t !== "MI");
  const pid: Record<string, string> = {};
  for (const t of teams) pid[t] = (await g.q(`update participants set user_id = $1, is_admin = $2 where game_id = $3 and franchise_code = $4 returning id`, [g.users.get(t), t === "SRH", id, t]))[0].id;
  const sound = async (when: string) => {
    const [{ h }] = await g.q(`select health_check() h`);
    expect(h, when).toMatchObject({ purse_mismatches: 0, squads_over_max: 0, overseas_over_max: 0, owned_in_sets: 0 });
    expect(await g.q(`select player_id from ownerships where valid_to is null group by game_id, player_id having count(*) > 1`), when).toEqual([]);
    expect(await g.q(`select 1 from participants where game_id = $1 and purse_lakh < 0`, [id]), when).toEqual([]);
  };

  // Retentions.
  const kept = new Set<number>();
  for (const t of teams) {
    const pool = async (capped: boolean) => (await g.q(`select id from players where ipl_team = $1 and is_capped = $2 order by id`, [t, capped])).map((r) => r.id as number);
    const [c, u] = [await pool(true), await pool(false)];
    const pick = (a: number[], n: number) => { const b = [...a]; return Array.from({ length: Math.min(n, a.length) }, () => b.splice(d(b.length), 1)[0]); };
    const picks = [...pick(c, 1 + d(4)), ...pick(u, d(3))];
    await at("SRH", `select admin_record_retentions($1, $2)`, [pid[t], picks]);
    picks.forEach((p) => kept.add(p));
  }
  await sound("after retentions");
  const planned = (await at("RR", `select sets_view()`)).sets.flatMap((s: any) => s.players.map((p: any) => p.id)) as number[];
  expect(planned.filter((p) => kept.has(p))).toEqual([]);
  expect(new Set(planned).size + kept.size).toBe(249);

  // Both halves of the auction, with rivals bidding, refusals, RTM and an undo now and then.
  const played: number[] = [];
  let rtms = 0;
  for (const room of ["marquee", "main"]) {
    await at("SRH", `select admin_open_room($1)`, [room]);
    while ((await at("SRH", `select room_state()`)).next.length) {
      let lot = await at("SRH", `select host_start_lot()`);
      played.push(lot.player_id);
      for (let i = 0, n = d(7); i < n; i++) {
        const t = teams[d(teams.length)];
        const amount = (lot.current_lakh ?? lot.base_lakh) + (lot.current_lakh ? 50 * (1 + d(3)) : 0);
        try { lot = await at(t, `select place_bid($1, $2)`, [lot.id, amount]); } catch (e) { expect((e as Error).message).toMatch(/already_leading|not_enough|purse|squad|overseas|bid_too_low|max/); }
      }
      lot = await at("SRH", `select host_hammer()`);
      if (lot.status === "rtm_offer") {
        rtms++;
        const holder = teams.find((t) => pid[t] === lot.rtm_holder_id)!;
        if (d(2)) { await g.expire(lot.id); lot = await at(holder, `select tick($1)`, [lot.id]); }
        else {
          const buyer = teams.find((t) => pid[t] === lot.leader_id)!;
          await at(holder, `select rtm_respond(true)`);
          lot = await at(buyer, `select rtm_raise()`);
          if (lot.status === "rtm_decide") lot = await at(holder, `select rtm_decide(true)`);
        }
        const over = await g.q(`select 1 from ownerships o join players p on p.id = o.player_id where o.acquired_via in ('retained', 'rtm') and o.valid_to is null
          group by o.participant_id having count(*) > 6 or count(*) filter (where p.is_capped) > 5 or count(*) filter (where not p.is_capped) > 2`);
        expect(over).toEqual([]);
      }
      expect(["sold", "unsold"]).toContain(lot.status);
      if (d(25) === 0) {
        await at("SRH", `select admin_undo_last()`);
        await at("SRH", `select host_resume()`).catch(() => null);
        // Whatever step it went back to, time runs out until he is sold.
        for (let i = 0; i < 4 && !["sold", "unsold"].includes((await g.lot(lot.id)).status); i++) { await g.expire(lot.id); await at("SRH", `select tick($1)`, [lot.id]); }
      }
    }
    await sound(`after the ${room} part`);
  }
  expect(played).toEqual(planned.filter((p) => played.includes(p))); // everyone once, in the order shown
  expect(new Set(played).size).toBe(249 - kept.size);
  expect(rtms).toBeGreaterThan(0);
  expect((await at("RR", `select room_state()`)).phase).toBe("auction");
  await at("SRH", `select admin_finish_auction()`);
  expect((await at("RR", `select room_state()`)).phase).toBe("season");

  // Trades: any two teams, two random players, some with money.
  await g.q(`update game_settings set min_squad = 1 where game_id = $1`, [id]);
  let agreed = 0;
  for (let i = 0; i < 20; i++) {
    const [a, b] = [teams[d(8)], teams[d(8)]];
    const one = async (t: Team) => { const r = await g.q(`select player_id from ownerships where participant_id = $1 and valid_to is null order by player_id`, [pid[t]]); return r[d(r.length)]?.player_id; };
    try {
      const n = await at<number>(a, `select trade_offer($1, $2, $3, $4)`, [pid[b], [await one(a)], [await one(b)], d(2) * 50]);
      await at(b, `select trade_answer($1, true)`, [n]);
      agreed++;
    } catch (e) { expect((e as Error).message).toMatch(/own_team|not_enough_money|too_many_overseas|squad_short|players_both_sides|invalid_trade|player_moved_on/); }
  }
  expect(agreed).toBeGreaterThan(3);
  await sound("after the trades");

  // Two matches: one this week, one after the trades count. Every point belongs to who had the player that day.
  const all = await g.q(`select id from players order by id`);
  const score = all.map((p) => ({ player_id: p.id, points: d(150) - 10 }));
  const days = await g.q(`select ((now() at time zone 'Asia/Kolkata')::date)::text today, ((now() at time zone 'Asia/Kolkata')::date + 9)::text later`);
  await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: "a", date: days[0].today, teams: ["RCB", "SRH"], abandoned: false, players: score }, { cricsheet_id: "b", date: days[0].later, teams: ["GT", "RR"], abandoned: false, players: score }])]);
  const rows = (await at("RR", `select leaderboard()`)).rows as { participant_id: string; points: number }[];
  for (const t of teams) {
    const [{ sum }] = await g.q(`select coalesce(sum(mp.points), 0)::int sum from match_points mp join matches m on m.id = mp.match_id
      join ownerships o on o.player_id = mp.player_id and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at) where o.participant_id = $1`, [pid[t]]);
    expect(rows.find((r) => r.participant_id === pid[t])!.points, t).toBe(sum);
  }
  // Nothing of this touched the other games.
  expect(await g.q(`select 1 from ownerships where game_id <> $1`, [id])).toEqual([]);
  // The stress test's cleanup removes such a game completely.
  await g.q(`update games set name = 'Bot game' where id = $1`, [id]);
  await g.su.query(readFileSync("scripts/stress/cleanup.sql", "utf8"));
  expect(await g.q(`select 1 from games where id = $1`, [id])).toEqual([]);
  expect(await g.q(`select 1 from participants where game_id = $1`, [id])).toEqual([]);
}, 120_000);

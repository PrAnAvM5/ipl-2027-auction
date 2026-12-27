import { afterEach, beforeEach, expect, it } from "vitest";
import { Game, type Team } from "./harness";

// Bugs the random games found on 27 December 2026. Each stays fixed.
let g: Game;
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update auction_state set open_room = null where game_id = 1`);
  await g.q(`update participants set rtm_cards = 0 where game_id = 1`);
});
afterEach(async () => {
  expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ purse_mismatches: 0, owned_in_sets: 0 });
  await g.close();
});
const csk = <T = any>(sql: string, p: unknown[] = []) => g.as<T>("CSK", `select ${sql}`, p);
const no = (sql: string, p: unknown[] = []) => g.err("CSK", `select ${sql}`, p);
const ids = async (where: string, n: number, skip = 0) => (await g.q(`select id from players where ${where} order by id offset $1 limit $2`, [skip, n])).map((r) => r.id as number);
const load = (teams: Partial<Record<Team, number[]>>) => csk(`admin_load_squads($1)`, [JSON.stringify({ teams: Object.fromEntries(Object.entries(teams).map(([t, l]) => [t, { players: l!.map((player_id) => ({ player_id, price_lakh: 100 })) }])) })]);
const state = () => g.as("RR", `select room_state()`);

it("taking back a marquee sale from the main sets opens the marquee set again", async () => {
  await csk(`admin_open_room('marquee')`);
  const l = await csk(`host_start_lot()`);
  await g.as("RR", `select place_bid($1, $2)`, [l.id, l.base_lakh]);
  await csk(`host_hammer()`);
  await csk(`admin_open_room('main')`);
  await csk(`admin_undo_last()`);
  expect(await state()).toMatchObject({ open_room: "marquee", lot: { id: l.id, status: "paused" } });
  await csk(`host_resume()`);
  await csk(`host_hammer()`);
  expect((await state()).lot).toMatchObject({ status: "sold", sold_to: g.pid("RR") });
});

it("nothing can be taken back once the auction is closed, so nobody is up behind closed doors", async () => {
  await csk(`admin_open_room('main')`);
  await csk(`host_start_lot()`);
  await csk(`host_hammer()`);
  await csk(`admin_finish_auction()`);
  expect(await no(`admin_undo_last()`)).toBe("room_closed");
});

it("an unsold player who was brought back can still be taken back, and is waiting once", async () => {
  await csk(`admin_open_room('main')`);
  const l = await csk(`host_start_lot()`);
  await csk(`host_hammer()`);
  expect(await csk(`admin_add_unsold_set()`)).toBe(1);
  await csk(`admin_undo_last()`);
  expect(await g.q(`select status from lots where player_id = $1`, [l.player_id])).toEqual([{ status: "paused" }]);
});

it("a player brought back in the main sets isn't dealt a second time", async () => {
  await csk(`admin_open_room('marquee')`);
  await csk(`host_start_lot()`);
  await csk(`host_hammer()`);
  await csk(`admin_open_room('main')`);
  await csk(`admin_add_unsold_set()`);
  await g.q(`delete from auction_sets where game_id = 1 and room = 'marquee'`);
  await csk(`admin_open_room('marquee')`);
  expect(await g.q(`select 1 from lots where status = 'queued' group by player_id having count(*) > 1`)).toEqual([]);
});

it("a reversed trade can't push a team over 8 overseas, or give players to a team that is out", async () => {
  const home = await ids("not is_overseas", 60), away = await ids("is_overseas", 9);
  await load({ RR: [...home.slice(0, 11), ...away.slice(0, 8)], GT: [...home.slice(20, 38), away[8]] });
  const swap = async (x: number, y: number) => { const n = await g.as("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [x], [y]]); await g.as("GT", `select trade_answer($1, true)`, [n]); return n; };
  const first = await swap(away[0], home[20]); // RR 7 abroad
  await swap(home[0], away[8]); // and 8 again
  expect(await no(`admin_reverse_trade($1)`, [first])).toBe("too_many_overseas");
  const third = await swap(home[1], home[21]);
  await csk(`admin_disqualify($1)`, [g.pid("RR")]);
  expect(await no(`admin_reverse_trade($1)`, [third])).toMatch(/^(player_moved_on|team_out)$/);
  expect(await g.q(`select 1 from ownerships where participant_id = $1 and valid_to is null`, [g.pid("RR")])).toEqual([]);
});

it("odd messages get a proper answer", async () => {
  for (const [body, room, why] of [["", "main", "invalid_message"], [null, "main", "invalid_message"], ["x".repeat(501), "main", "invalid_message"], ["hi", "attic", "invalid_room"]])
    expect(await g.err("RR", `select send_chat($1, $2)`, [body, room])).toBe(why);
  for (let i = 0; i < 30; i++) await g.as("RR", `select send_chat('hi')`);
  expect(await g.err("RR", `select send_chat('hi')`)).toBe("too_fast");
});

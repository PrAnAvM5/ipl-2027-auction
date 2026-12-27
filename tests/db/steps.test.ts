import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update auction_state set open_room = null where game_id = 1`);
  await g.q(`update game_settings set min_squad = 1`);
});
afterEach(async () => { await g.close(); });
const csk = <T = any>(sql: string, p: unknown[] = []) => g.as<T>("CSK", sql, p);
const no = (t: Team, sql: string, p: unknown[] = []) => g.err(t, sql, p);
const phase = async () => (await csk(`select room_state()`)).phase;
const trading = async () => (await g.as<any>("RR", `select trades_view()`)).open;
const of = async (t: Team, n: number) => (await g.q(`select id from players where ipl_team = $1 and is_capped order by id limit $2`, [t, n])).map((r) => r.id);
/** The next player goes to a team, or unsold. */
async function sell(to?: Team) {
  const l = await csk<any>(`select host_start_lot()`);
  if (to) await g.as(to, `select place_bid($1, $2)`, [l.id, l.base_lakh]);
  const s = await csk<any>(`select host_hammer()`);
  if (s.status === "rtm_offer") { await g.expire(l.id); await csk(`select tick($1)`, [l.id]); }
  return l.player_id as number;
}

describe("the steps of a game", () => {
  it("go retentions, marquee set, main sets, finished, trades, and never back by accident", async () => {
    await csk(`select admin_record_retentions($1, $2)`, [g.pid("RR"), await of("RR", 2)]);
    await csk(`select admin_record_retentions($1, $2)`, [g.pid("RR"), await of("RR", 3)]); // still free to change
    expect([await phase(), await trading()]).toEqual(["setup", false]);

    await csk(`select admin_open_room('marquee')`);
    await sell("RR");
    expect(await no("CSK", `select admin_record_retentions($1, $2)`, [g.pid("GT"), await of("GT", 1)])).toBe("retentions_locked");
    expect(await no("CSK", `select admin_set_marquee('{}')`)).toBe("marquee_started");
    const mine = (await g.q(`select player_id from ownerships where participant_id = $1 limit 1`, [g.pid("RR")]))[0].player_id;
    expect(await no("RR", `select trade_offer($1, $2, $2)`, [g.pid("GT"), [mine]])).toBe("trades_closed");
    expect(await no("RR", `select replacement_ask($1, 1)`, [mine])).toBe("trades_closed");
    await csk(`select admin_load_fixtures($1)`, [JSON.stringify([{ match_no: 1, home: "RCB", away: "SRH", starts_at: new Date(Date.now() + 9e8).toISOString() }])]);
    const [m] = await g.q(`select id from matches`);
    expect(await no("RR", `select declare_power($1, 'surge')`, [m.id])).toBe("season_not_started"); // cards aren't wasted

    await csk(`select admin_open_room(null)`); // a break
    expect([await phase(), await trading()]).toEqual(["auction", false]);
    await csk(`select admin_open_room('main')`);
    const bought = await sell("GT");
    expect(await no("RR", `select admin_finish_auction()`)).toBe("admin_only");
    await csk(`select admin_finish_auction()`);
    expect([await phase(), await trading()]).toEqual(["season", true]);
    await g.as("RR", `select declare_power($1, 'surge')`, [m.id]);

    // Everyone who was still waiting is unsold, and a trade doesn't bring the auction back.
    const waiting = (await g.as<any[]>("RR", `select player_list()`)).filter((p) => !["sold", "unsold"].includes(p.status));
    expect(waiting).toEqual([]);
    const sets = (await g.as<any>("RR", `select sets_view()`)).sets;
    expect(sets.flatMap((s: any) => s.players).filter((p: any) => p.status === "queued")).toEqual([]);
    await g.as("GT", `select trade_answer($1, true)`, [await g.as("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [mine], [bought]])]);
    expect([await phase(), await trading()]).toEqual(["season", true]);
    expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ owned_in_sets: 0, purse_mismatches: 0 });
  });

  it("let an admin open a finished auction again, which closes the trades until it is finished", async () => {
    await csk(`select admin_open_room('marquee')`);
    await sell("RR");
    await csk(`select admin_finish_auction()`);
    await csk(`select admin_open_room('marquee')`);
    expect(await trading()).toBe(false);
    expect((await csk<any>(`select sets_view()`)).sets[0].players.filter((p: any) => p.status === "queued")).toHaveLength(30); // where it stopped
    await sell();
    await csk(`select admin_finish_auction()`);
    expect(await trading()).toBe(true);
  });

  it("don't finish an auction that hasn't begun", async () => {
    expect(await no("CSK", `select admin_finish_auction()`)).toBe("nothing_auctioned");
    await csk(`select admin_open_room('marquee')`);
    await csk(`select host_start_lot()`);
    await csk(`select admin_finish_auction()`); // only the first player was up: nothing happened yet
    expect(await phase()).toBe("setup");
  });

  // What happened to Game 1 on staging: squads loaded, the auction opened again by mistake, a player paused.
  it.each([["paused", 0], ["live", 2], ["rtm_offer", 1]])("let a finished game that was opened again be finished with a player %s", async (status, bids) => {
    const pool = (await g.q(`select id from players where not is_overseas and id not in (select player_id from marquee_players where game_id = 1) order by id limit 57`)).map((r) => r.id);
    const teams = Object.fromEntries((["RR", "GT", "KKR"] as const).map((t, i) => [t, { players: pool.slice(i * 19, i * 19 + 19).map((player_id) => ({ player_id, price_lakh: 100 })) }]));
    await csk(`select admin_load_squads($1)`, [JSON.stringify({ teams })]);
    expect(await phase()).toBe("season");
    const books = () => g.q(`select id, purse_lakh, (select count(*)::int from ownerships o where o.participant_id = p.id and o.valid_to is null) n from participants p order by id`);
    const before = await books();
    const unsold = async () => (await g.as<any[]>("RR", `select player_list()`)).filter((p) => p.status === "unsold").length;
    expect(await unsold()).toBe(249 - 57);

    await csk(`select admin_open_room('marquee')`);
    expect(await no("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [pool[0]], [pool[19]]])).toBe("trades_closed");
    const lot = await csk(`select host_start_lot()`);
    for (let i = 0; i < bids; i++) await g.as(i % 2 ? "GT" : "RR", `select place_bid($1, $2)`, [lot.id, lot.base_lakh + i * 50]);
    if (status === "paused") await csk(`select host_pause()`);
    if (status === "rtm_offer") {
      await g.q(`update participants p set rtm_cards = 6 from players pl where pl.id = $1 and p.franchise_code = pl.ipl_team and p.game_id = 1`, [lot.player_id]);
      await csk(`select host_hammer()`);
      if ((await g.lot(lot.id)).status === "sold") return; // RR leads and it is his own player
    }
    expect((await g.lot(lot.id)).status).toBe(status);
    await csk(`select admin_finish_auction()`);

    expect(await phase()).toBe("season");
    expect(await books()).toEqual(before);
    expect(await unsold()).toBe(249 - 57);
    expect((await g.as("RR", `select trades_view()`)).open).toBe(true);
    expect((await g.as("RR", `select room_state()`)).lot).toBeNull();
    expect(await g.q(`select 1 from bids where undone_at is null`)).toEqual([]);
    await g.as("RR", `select trade_offer($1, $2, $3)`, [g.pid("GT"), [pool[0]], [pool[19]]]);
    expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ purse_mismatches: 0 });
  });

  it("don't let an auction be cleared once its points count", async () => {
    await csk(`select admin_open_room('marquee')`);
    const p = await sell("RR");
    await csk(`select admin_finish_auction()`);
    await g.q(`select _import_matches($1)`, [JSON.stringify([{ cricsheet_id: "x", date: "2027-04-01", teams: ["RCB", "SRH"], abandoned: false, players: [{ player_id: p, points: 10 }] }])]);
    expect(await no("CSK", `select admin_clear_auction('YES')`)).toBe("season_started");
  });

  it("never wait for the RTM of a team nobody plays", async () => {
    await csk(`select admin_open_room('marquee')`);
    const [l] = await g.q(`select l.id from lots l join auction_sets x on x.id = l.set_id join players p on p.id = l.player_id where x.room = 'marquee' and p.ipl_team = 'MI' limit 1`);
    await g.q(`update participants set rtm_cards = 6, user_id = null where game_id = 1 and franchise_code = 'MI'`);
    await csk(`select host_start_lot($1)`, [l.id]);
    await g.as("RR", `select place_bid($1, 1000)`, [l.id]);
    expect((await csk<any>(`select host_hammer()`)).status).toBe("sold");
  });

  it("free the retentions again after clearing", async () => {
    await csk(`select admin_open_room('marquee')`);
    await sell("RR");
    await csk(`select admin_clear_auction('YES')`);
    await csk(`select admin_record_retentions($1, $2)`, [g.pid("GT"), await of("GT", 1)]);
    expect(await phase()).toBe("setup");
  });
});

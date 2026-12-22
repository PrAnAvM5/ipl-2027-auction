import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });

describe("room_state", () => {
  it("works before anything has been set up", async () => {
    const s = await g.as("DC", `select room_state()`);
    expect(s).toMatchObject({ lot: null, player: null, set: null, bids: [], next: [], phase: "setup" });
    expect(s.squads).toHaveLength(10);
    expect(s.limits).toEqual({ min_squad: 18, max_squad: 25, max_overseas: 8 });
    expect(Math.abs(s.server_now - Date.now())).toBeLessThan(5000);
  });

  it("returns the lot on the block, its bids without undone ones, and who is next", async () => {
    await g.as("CSK", `select admin_build_sets(26, 'seed')`);
    const lot = await g.as("CSK", `select host_start_lot()`);
    for (const [t, extra] of [["DC", 0], ["GT", 100], ["RR", 200]] as const)
      await g.as(t, `select place_bid($1, $2)`, [lot.id, lot.base_lakh + extra]);
    await g.as("CSK", `select admin_undo_last()`);
    const s = await g.as("KKR", `select room_state()`);
    expect(s.lot).toMatchObject({ id: lot.id, status: "paused", leader_id: g.pid("GT") });
    expect(s.player.id).toBe(lot.player_id);
    expect(s.set).toEqual({ name: "Set 1", ordinal: 1, count: 9, size: 26 });
    expect(s.bids.map((b: any) => b.participant_id)).toEqual([g.pid("GT"), g.pid("DC")]);
    expect(s.next).toHaveLength(2);
    const order = await g.q(`select l.id from lots l join auction_sets x on x.id = l.set_id where status = 'queued' order by x.ordinal, l.ordinal limit 2`);
    expect(s.next.map((n: any) => n.lot_id)).toEqual(order.map((o) => o.id));
  });

  it("is only for participants, and never contains an email address", async () => {
    expect(JSON.stringify(await g.as("DC", `select room_state()`))).not.toContain("@");
    const [u] = await g.q(`insert into auth.users (email) values ('stranger@example.com') returning id`);
    g.users.set("DC", u.id);
    expect(await g.err("DC", `select room_state()`)).toBe("not_a_participant");
  });
});

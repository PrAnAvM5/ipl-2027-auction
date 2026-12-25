import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });

describe("room_state", () => {
  it("works before anything has been set up", async () => {
    const s = await g.as("DC", `select room_state()`);
    expect(s).toMatchObject({ lot: null, player: null, set: null, bids: [], next: [], phase: "auction" });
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
    expect(s.set).toEqual({ name: "Set 1", room: "main", ordinal: 1, count: 9, size: 26 });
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

describe("chat_feed", () => {
  it("mixes messages and sales in the order they happened, and drops undone sales", async () => {
    await g.as("DC", `select send_chat('hello', 'auction')`);
    const a = await g.startLotFor("Ben Stokes");
    await g.as("DC", `select place_bid($1, 200)`, [a]);
    await g.as("CSK", `select host_hammer()`);
    await g.as("GT", `select send_chat('well bought', 'auction')`);
    await g.startLotFor("Siddharth Joon");
    await g.as("CSK", `select host_hammer()`); // unsold
    let feed = await g.as<any>("KKR", `select chat_feed('auction')`);
    expect(feed.map((x: any) => x.body ?? `${x.player}:${x.sold_lakh}`)).toEqual([
      "hello", "Ben Stokes:200", "well bought", "Siddharth Joon:null",
    ]);
    expect(feed[1].sold_to).toBe(g.pid("DC"));
    await g.as("CSK", `select admin_undo_last()`);
    feed = await g.as<any>("KKR", `select chat_feed('auction')`);
    expect(feed.at(-1).body).toBe("well bought");
  });

  it("returns the newest messages when there are more than the limit, oldest first", async () => {
    for (let i = 1; i <= 7; i++) await g.as("DC", `select send_chat($1)`, [`m${i}`]);
    expect((await g.as<any>("DC", `select chat_feed('main', 3)`)).map((x: any) => x.body)).toEqual(["m5", "m6", "m7"]);
    expect((await g.as<any>("DC", `select room_state()`)).last_chat).toMatchObject({ auction: 0, main: expect.any(Number) });
  });
});

describe("player_list", () => {
  it("shows all 249 players and where each one stands", async () => {
    const st = async (name: string) => (await g.as<any>("DC", `select player_list()`)).find((p: any) => p.name === name);
    expect(await g.as<any>("DC", `select player_list()`)).toHaveLength(249);
    expect((await st("Suryakumar Yadav")).status).toBe("marquee");
    const lot = await g.startLotFor("Ben Stokes");
    expect((await st("Ben Stokes")).status).toBe("live");
    await g.as("DC", `select place_bid($1, 200)`, [lot]);
    await g.as("CSK", `select host_hammer()`);
    expect(await st("Ben Stokes")).toMatchObject({ status: "sold", owner_id: g.pid("DC"), price_lakh: 200, via: "auction" });
    await g.startLotFor("Siddharth Joon");
    await g.as("CSK", `select host_hammer()`);
    expect(await st("Siddharth Joon")).toMatchObject({ status: "unsold", base_lakh: 30 });
    await g.as("CSK", `select admin_add_unsold_set()`);
    expect(await st("Siddharth Joon")).toMatchObject({ status: "upcoming", set: "Accelerated round" });
  });

  it("is only for participants", async () => {
    const [u] = await g.q(`insert into auth.users (email) values ('stranger@example.com') returning id`);
    g.users.set("DC", u.id);
    for (const f of ["chat_feed()", "player_list()"]) expect(await g.err("DC", `select ${f}`)).toBe("not_a_participant");
  });
});

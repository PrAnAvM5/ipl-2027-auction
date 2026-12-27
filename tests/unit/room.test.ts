import { describe, expect, it } from "vitest";
import { ServerClock } from "../../src/lib/room/clock.ts";
import { applyLot, applySquad, closingDelay, isBehind, isPlainBid, remainingMs, secondsLeft, textOn } from "../../src/lib/room/state.ts";
import type { Lot, RoomState } from "../../src/lib/room/types.ts";

const lot = (over: Partial<Lot> = {}): Lot => ({
  id: 1, player_id: 9, ordinal: 1, base_lakh: 200, status: "live", current_lakh: null, leader_id: null, rtm_holder_id: null, timer_seconds: 30,
  deadline: "2027-01-01T00:00:30Z", paused_remaining_ms: null, sold_to: null, sold_lakh: null, version: 1, ...over,
});
const room = (over: Partial<RoomState> = {}): RoomState => ({
  server_now: 0, phase: "auction", limits: { min_squad: 18, max_squad: 25, max_overseas: 8 }, lot: lot(), player: null, set: null,
  bids: [], next: [], last_chat: { main: 0, auction: 0 }, trades: 0, chats: 0, replacements: 0, sets: 0, taken: [], out: [], first_match: null, check_due: false, open_room: "main", rooms: {}, steps: [], default_timer: 30, undo: null,
  squads: ["a", "b"].map((id) => ({ participant_id: id, display_name: id, franchise_code: id, purse_lakh: 12000, rtm_cards: 6, squad_count: 0, overseas_count: 0 })),
  ...over,
});

describe("server clock", () => {
  it("has no opinion before the first sample", () => expect(new ServerClock().now(5)).toBeNull());
  it("corrects a phone whose clock is wrong", () => {
    const c = new ServerClock();
    c.sample(1_000_050, 400_000, 400_100); // phone is ~600 s behind; 100 ms round trip
    expect(c.now(400_100)).toBe(1_000_100);
  });
  it("trusts the quickest round trip, not the latest", () => {
    const c = new ServerClock();
    c.sample(10_020, 0, 40);
    c.sample(13_000, 1000, 4000); // slow, lopsided reply
    expect(c.offset).toBe(10_000);
  });
  it("forgets old samples, so a phone clock change is picked up", () => {
    const c = new ServerClock(2);
    c.sample(10_005, 0, 10);
    c.sample(50_050, 0, 100);
    c.sample(50_050, 0, 100);
    expect(c.offset).toBe(50_000);
  });
});

describe("live lot messages", () => {
  const bid = (id: number, participant_id: string, amount_lakh: number) => ({ id, participant_id, amount_lakh });
  it("shows a new bid at once, with the history and what Undo takes back", () => {
    const s = applyLot(room(), { ...lot({ version: 3, current_lakh: 250, leader_id: "b" }), server_now: 5, bids: [bid(9, "b", 250), bid(8, "a", 200)], undo: { event_id: 7, kind: "bid" } });
    expect(s.lot).toMatchObject({ current_lakh: 250, leader_id: "b" });
    expect(s.bids.map((b) => [b.participant_id, b.amount_lakh])).toEqual([["b", 250], ["a", 200]]);
    expect(s.undo).toEqual({ event_id: 7, kind: "bid" });
    expect(s.lot).not.toHaveProperty("bids");
  });
  it("needs the whole room again for everything but a bid", () => {
    const live = lot({ version: 2 }), bids = [bid(1, "a", 200)];
    expect(isPlainBid(live, { ...lot({ version: 3, leader_id: "a" }), bids })).toBe(true);
    expect(isPlainBid(live, { ...lot({ version: 9, leader_id: "a" }), bids })).toBe(true); // a few were missed: this one is complete
    for (const other of [{ status: "paused" as const }, { status: "sold" as const }, { status: "rtm_offer" as const }, { id: 2 }]) expect(isPlainBid(live, { ...lot({ version: 3, ...other }), bids })).toBe(false);
    expect(isPlainBid(lot({ status: "paused" }), { ...lot({ version: 3 }), bids })).toBe(false); // resumed
    expect(isPlainBid(null, { ...lot(), bids })).toBe(false);
    expect(isPlainBid(live, lot({ version: 3 }))).toBe(false); // an older server
  });
  it("lets one team after the other ask to close a lot", () => {
    const s = room();
    expect(closingDelay(s, "a", 0)).toBe(50);
    expect(closingDelay(s, "b", 0)).toBe(200);
    expect(closingDelay(s, null, 1)).toBe(1650);
  });
  it("ignores late and repeated messages", () => {
    const s = room({ lot: lot({ version: 5, current_lakh: 400 }) });
    expect(applyLot(s, lot({ version: 4, current_lakh: 350 }))).toBe(s);
    expect(applyLot(s, lot({ version: 5, current_lakh: 400 }))).toBe(s);
  });
  it("ignores messages about another lot", () => {
    const s = room();
    expect(applyLot(s, lot({ id: 2, version: 9 }))).toBe(s);
    expect(applyLot(room({ lot: null }), lot()).lot).toBeNull();
  });
  it("shows the next player at once when the message brings him along", () => {
    const up = { player: { id: 10 } as RoomState["player"], set: { ordinal: 2 } as RoomState["set"] };
    const sold = room({ lot: lot({ status: "sold", sold_to: "a" }), bids: [{ id: 1, participant_id: "a", amount_lakh: 200 }], next: [{ lot_id: 2 }, { lot_id: 3 }] as RoomState["next"] });
    const s = applyLot(sold, { ...lot({ id: 2, player_id: 10 }), up });
    expect(s).toMatchObject({ lot: { id: 2 }, player: { id: 10 }, set: { ordinal: 2 }, bids: [], next: [{ lot_id: 3 }] });
    const busy = room();
    expect(applyLot(busy, { ...lot({ id: 2 }), up })).toBe(busy); // never over a player who is still up
  });
  it("spots an answer that was read before a message already on screen", () => {
    const shown = room({ lot: lot({ version: 5 }) });
    expect(isBehind(room({ lot: lot({ version: 4 }) }), shown)).toBe(true);
    expect(isBehind(room({ lot: lot({ version: 5 }) }), shown)).toBe(false);
    expect(isBehind(room({ lot: lot({ id: 2, version: 1 }) }), shown)).toBe(false);
  });
  it("updates only the squad that changed", () => {
    const s = applySquad(room(), { ...room().squads[1], purse_lakh: 11800, squad_count: 1 });
    expect(s.squads.map((q) => q.purse_lakh)).toEqual([12000, 11800]);
  });
});

describe("countdown", () => {
  const at = (iso: string) => new Date(iso).getTime();
  it("counts down to the server's deadline", () => expect(remainingMs(lot(), at("2027-01-01T00:00:10Z"))).toBe(20_000));
  it("is frozen while paused", () =>
    expect(remainingMs(lot({ status: "paused", deadline: null, paused_remaining_ms: 7000 }), 0)).toBe(7000));
  it("is unknown until the clock is synced or when no timer runs", () => {
    expect(remainingMs(lot(), null)).toBeNull();
    expect(remainingMs(lot({ status: "sold", deadline: null }), 0)).toBeNull();
    expect(remainingMs(null, 0)).toBeNull();
  });
  it.each([[20_000, 20], [19_001, 20], [1, 1], [0, 0], [-500, 0]])("%i ms shows %i", (ms, s) => expect(secondsLeft(ms)).toBe(s));
});

describe("text on franchise colours", () => {
  it.each([["#FFD21F", "#14163a"], ["#5A2CA0", "#fff"], ["#D3202F", "#fff"], ["#2AA7D8", "#14163a"], ["#FF7A1A", "#14163a"], ["#F0559D", "#14163a"], ["#1C2C56", "#fff"]])("%s uses %s", (bg, fg) =>
    expect(textOn(bg)).toBe(fg));
});

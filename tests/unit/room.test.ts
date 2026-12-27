import { describe, expect, it } from "vitest";
import { ServerClock } from "../../src/lib/room/clock.ts";
import { applyLot, applySquad, isBehind, remainingMs, secondsLeft, textOn } from "../../src/lib/room/state.ts";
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
  it("shows a new bid at once and adds it to the history", () => {
    const s1 = applyLot(room(), lot({ version: 2, current_lakh: 200, leader_id: "a" }));
    const s2 = applyLot(s1, lot({ version: 3, current_lakh: 250, leader_id: "b" }));
    expect(s2.lot).toMatchObject({ current_lakh: 250, leader_id: "b" });
    expect(s2.bids.map((b) => [b.participant_id, b.amount_lakh])).toEqual([["b", 250], ["a", 200]]);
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
  it("does not add a bid when a lot is paused, undone or sold", () => {
    const s = room({ lot: lot({ version: 2, current_lakh: 250, leader_id: "b" }), bids: [{ id: 1, participant_id: "b", amount_lakh: 250 }] });
    expect(applyLot(s, lot({ version: 3, status: "paused", current_lakh: 200, leader_id: "a" })).bids).toHaveLength(1);
    expect(applyLot(s, lot({ version: 3, status: "sold", current_lakh: 250, leader_id: "b" })).bids).toHaveLength(1);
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
  it.each([["#F9CD05", "#000"], ["#6B3FA0", "#fff"], ["#D1242F", "#fff"], ["#9FB4C8", "#000"]])("%s uses %s", (bg, fg) =>
    expect(textOn(bg)).toBe(fg));
});

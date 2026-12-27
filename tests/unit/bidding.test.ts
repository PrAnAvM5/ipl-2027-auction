import { describe, expect, it } from "vitest";
import { bidOptions, checkAmount, explain, undoLabel } from "../../src/lib/room/bidding.ts";
import type { Lot, Player, RoomState, Squad } from "../../src/lib/room/types.ts";

function room(l: Partial<Lot> = {}, me: Partial<Squad> = {}, p: Partial<Player> = {}): RoomState {
  return {
    server_now: 0, phase: "auction", limits: { min_squad: 18, max_squad: 25, max_overseas: 8 },
    lot: {
      id: 1, player_id: 1, ordinal: 1, base_lakh: 200, status: "live", current_lakh: null, leader_id: null, rtm_holder_id: null, timer_seconds: 30,
      deadline: null, paused_remaining_ms: null, sold_to: null, sold_lakh: null, version: 1, ...l,
    },
    player: { id: 1, name: "X", role: "Batter", nationality: "India", ipl_team: "MI", is_overseas: false, is_capped: true, ...p },
    set: null, bids: [], next: [], last_chat: { main: 0, auction: 0 }, trades: 0, chats: 0, replacements: 0, sets: 0, taken: [], out: [], first_match: null, check_due: false, open_room: "main", rooms: {}, default_timer: 30,
    steps: [{ from_lakh: 0, step_lakh: 10 }, { from_lakh: 100, step_lakh: 25 }, { from_lakh: 400, step_lakh: 50 }], undo: null,
    squads: [{ participant_id: "me", display_name: "", franchise_code: "CSK", purse_lakh: 12000, rtm_cards: 6, squad_count: 0, overseas_count: 0, ...me }],
  };
}
const opts = (...a: Parameters<typeof room>) => bidOptions(room(...a), "me");

describe("what a team may bid", () => {
  it("opens at the base price, then offers the next step", () => {
    expect(opts()).toMatchObject({ can: true, min: 200 });
    expect(opts({ current_lakh: 200, leader_id: "x" })).toMatchObject({ min: 225 });
    expect(opts({ current_lakh: 650, leader_id: "x" })).toMatchObject({ min: 700 });
    expect(opts({ base_lakh: 30, current_lakh: 30, leader_id: "x" })).toMatchObject({ min: 40 });
  });
  it("lets a team spend its whole purse", () => {
    expect(opts({ current_lakh: 650, leader_id: "x" }, { purse_lakh: 700, squad_count: 3 })).toMatchObject({ can: true, min: 700, max: 700 });
  });
  it("hides bidding when the next bid is more than the purse", () => {
    expect(opts({ current_lakh: 650, leader_id: "x" }, { purse_lakh: 699 })).toEqual({
      can: false, reason: "Not enough purse: the next bid is ₹7 Cr and you have ₹6.99 Cr.",
    });
  });
  it("hides bidding on overseas players at 8 overseas, but not on Indian players", () => {
    expect(opts({}, { squad_count: 10, overseas_count: 8 }, { is_overseas: true })).toMatchObject({ can: false, reason: expect.stringContaining("8/8") });
    expect(opts({}, { squad_count: 10, overseas_count: 8 })).toMatchObject({ can: true });
    expect(opts({}, { squad_count: 10, overseas_count: 7 }, { is_overseas: true })).toMatchObject({ can: true });
  });
  it("hides bidding with a full squad, when leading, and while paused", () => {
    expect(opts({}, { squad_count: 25 })).toMatchObject({ can: false, reason: expect.stringContaining("25/25") });
    expect(opts({ current_lakh: 500, leader_id: "me" })).toEqual({ can: false, reason: "You have the highest bid at ₹5 Cr." });
    expect(opts({ status: "paused" })).toEqual({ can: false, reason: "Paused by the host." });
  });
  it("shows nothing once the lot is over", () => {
    expect(opts({ status: "sold" })).toBeNull();
    expect(opts({ status: "unsold" })).toBeNull();
    expect(bidOptions({ ...room(), lot: null }, "me")).toBeNull();
  });
});

describe("a typed amount", () => {
  const o = { min: 700, max: 4150 };
  it("accepts anything from the lowest bid to the whole purse", () => {
    expect(checkAmount(700, o)).toBeNull();
    expect(checkAmount(4150, o)).toBeNull();
  });
  it("explains what is wrong", () => {
    expect(checkAmount(null, o)).toMatch(/Type an amount/);
    expect(checkAmount(699, o)).toBe("The lowest bid now is ₹7 Cr.");
    expect(checkAmount(4151, o)).toBe("You only have ₹41.5 Cr.");
  });
});

describe("words", () => {
  it("names what Undo takes back", () => {
    expect(["bid", "start", "hammer_sold", "timeout_sold", "timeout_unsold", "rtm_offered", "rtm_lapsed", "rtm_cancelled", "other"].map(undoLabel)).toEqual([
      "Undo bid", "Undo start", "Undo sale", "Undo sale", "Undo unsold", "Back to bidding", "Undo sale", "Undo sale", "Undo last",
    ]);
  });
  it("says that bidding is over while an RTM is paused", () => {
    const paused = (from: string) => bidOptions(room({ status: "paused", paused_from: from, leader_id: "x", current_lakh: 200 }), "me");
    expect(paused("rtm_offer")).toMatchObject({ can: false, reason: expect.stringContaining("Bidding on this player is over") });
    expect(paused("live")).toMatchObject({ can: false, reason: "Paused by the host." });
  });
  it("never shows a raw database error", () => {
    expect(explain("bid_too_low")).toMatch(/Someone bid first/);
    expect(explain('duplicate key value violates "x"')).toMatch(/didn't go through/);
    expect(explain(undefined)).toMatch(/didn't go through/);
  });
});

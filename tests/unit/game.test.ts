import { describe, expect, it } from "vitest";
import { gameIdFrom, ordinal, safeNext, stageOf } from "../../src/lib/game.ts";
import { biggest, type Purchase, spending } from "../../src/lib/room/recap.ts";
import { rtmStep } from "../../src/lib/room/rtm.ts";
import type { Lot, LotStatus } from "../../src/lib/room/types.ts";
import { parseRulebook } from "../../src/lib/rulebook.ts";

it("knows which game a page is about", () => {
  expect(["/g/2", "/g/2/admin", "/g/12/"].map(gameIdFrom)).toEqual([2, 2, 12]);
  expect(["/", "/games/2", "/g/x", "/g/2x", "/join/g/2"].map(gameIdFrom)).toEqual([null, null, null, null, null]);
});

it("only sends people on to invite links after signing in", () => {
  const ok = `/join/${"a1".repeat(16)}`;
  expect(safeNext(ok)).toBe(ok);
  for (const bad of ["https://evil.example", "//evil.example", "/join/../g/1", `${ok}?x=//evil`, "/g/1", "", undefined]) expect(safeNext(bad)).toBe("/");
});

it("describes a game and a rank in plain words", () => {
  expect(stageOf({ phase: "auction", open_room: "marquee", teams: 8 })).toBe("Marquee set on now");
  expect(stageOf({ phase: "season", open_room: null, teams: 8 })).toBe("Season");
  expect(stageOf({ phase: "setup", open_room: null, teams: 0 })).toBe("New, nobody has joined yet");
  expect([1, 2, 3, 4, 11, 12, 13, 21, 102].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "102nd"]);
});

describe("RTM", () => {
  const at = (status: LotStatus, me: string | null) => rtmStep({ status, rtm_holder_id: "old", leader_id: "new" } as Lot, me, (id) => (id === me ? "You" : id === "old" ? "GT" : "RCB"));
  it("asks the old team, then the buyer, then the old team", () => {
    expect([at("rtm_offer", "old"), at("rtm_raise", "new"), at("rtm_decide", "old")].map((s) => s.act)).toEqual(["offer", "raise", "decide"]);
  });
  it("tells everyone else who they are waiting for", () => {
    for (const s of ["rtm_offer", "rtm_raise", "rtm_decide"] as const) for (const me of ["other", null]) expect(at(s, me).act).toBe("wait");
    expect(at("rtm_offer", "new")).toEqual({ act: "wait", text: "Bidding is over. GT can use RTM to take him from you." });
  });
});

it("ranks auction buys without retentions, and adds up spending with them", () => {
  const p = (player: string, participant_id: string, price_lakh: number, via: Purchase["via"]): Purchase => ({ player, participant_id, price_lakh, via, role: "Batter", ipl_team: "MI", is_overseas: false });
  const all = [p("Kept", "a", 1800, "retained"), p("X", "a", 500, "auction"), p("Y", "b", 900, "marquee"), p("Z", "b", 900, "rtm")];
  expect(biggest(all, 2).map((x) => x.player)).toEqual(["Y", "Z"]);
  expect(spending(all)).toEqual([{ participant_id: "a", total: 2300, retained: 1800, bought: 500, players: 2 }, { participant_id: "b", total: 1800, retained: 0, bought: 1800, players: 2 }]);
});

it("reads the rulebook's headings, lists and paragraphs", () => {
  expect(parseRulebook("## Money\n- a\n- b\n\nText <b>x</b>\n- c")).toEqual([
    { kind: "heading", text: "Money" }, { kind: "list", items: ["a", "b"] }, { kind: "text", text: "Text <b>x</b>" }, { kind: "list", items: ["c"] },
  ]);
});

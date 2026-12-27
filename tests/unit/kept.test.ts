import { describe, expect, it } from "vitest";
import { type Kept, needed, newKept, outdate, question } from "../../src/lib/season/kept.ts";

const kept = (over: Partial<Kept> = {}): Kept => ({ ...newKept({ data: 1, state: "ready" }), key: "1", at: 1000, turn: 1, ...over });

describe("answers that are kept", () => {
  it("asks when there is nothing yet, or the last try failed", () => {
    expect(needed(newKept({ data: null, state: "loading" }), "1", 1000, 800)).toBe(true);
    expect(needed(kept({ answer: { data: 1, state: "failed" } }), "1", 1000, 800)).toBe(true);
  });
  it("asks again when something changed or the answer is old", () => {
    expect(needed(kept(), "1", 1500, 800)).toBe(false);
    expect(needed(kept(), "2", 1500, 800)).toBe(true);
    expect(needed(kept(), "1", 1900, 800)).toBe(true);
    expect(needed(kept(), "null", 1500, 800)).toBe(false);
  });
  it("shares a question that is on its way, but not one from before a change", () => {
    expect(needed(kept({ asking: "2" }), "2", 9000, 800)).toBe(false);
    expect(needed(kept({ asking: "2" }), "null", 9000, 800)).toBe(false);
    expect(needed(kept({ asking: "2" }), "3", 9000, 800)).toBe(true);
  });
  it("asks again after an action on this phone, however new the answer", () => {
    const k = kept({ asking: "1" });
    outdate(k);
    expect(needed(k, "null", 1001, 60_000)).toBe(true);
  });
  it("tells one team's points from another's", () => {
    expect(question("leaderboard", {})).toBe("leaderboard");
    expect(question("team_points", { p_participant: "a" })).not.toBe(question("team_points", { p_participant: "b" }));
  });
});

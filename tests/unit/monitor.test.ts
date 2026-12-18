import { describe, expect, it } from "vitest";
import { evaluate, median, type HealthReport } from "../../scripts/monitor/evaluate";

const healthy: HealthReport = {
  db_now: 1_000_000,
  phase: "auction",
  participants: 10,
  lots_on_block: 1,
  overdue_lots: 0,
  squads_over_max: 0,
  overseas_over_max: 0,
  purse_mismatches: 0,
};

describe("monitor evaluate", () => {
  it("reports nothing for a healthy system", () => {
    expect(evaluate(healthy, 120, 1_000_050)).toEqual([]);
  });

  it("flags slow database round trips", () => {
    expect(evaluate(healthy, 2000, 1_000_000)[0]).toMatch(/2000 ms/);
  });

  it("flags clock skew beyond the limit", () => {
    expect(evaluate(healthy, 100, 1_010_000)).toHaveLength(1);
  });

  it.each([
    ["overdue_lots", /past their timer/],
    ["squads_over_max", /maximum size/],
    ["overseas_over_max", /overseas limit/],
    ["purse_mismatches", /ledger/],
  ] as const)("flags %s", (key, msg) => {
    const problems = evaluate({ ...healthy, [key]: 1 }, 100, 1_000_000);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(msg);
  });

  it("flags more than one lot on the block", () => {
    expect(evaluate({ ...healthy, lots_on_block: 2 }, 100, 1_000_000)[0]).toMatch(/at once/);
  });
});

describe("median", () => {
  it("handles odd and even counts", () => {
    expect(median([300, 100, 200])).toBe(200);
    expect(median([100, 200, 400, 300])).toBe(250);
  });
});

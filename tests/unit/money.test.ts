import { describe, expect, it } from "vitest";
import { crore, formatCr, minNextBid, parseCrInput } from "../../src/lib/money.ts";

describe("money formatting", () => {
  it.each([
    [650, "6.5"],
    [30, "0.3"],
    [25, "0.25"],
    [1200, "12"],
    [1225, "12.25"],
    [12000, "120"],
  ])("%i lakh is %s Cr", (lakh, cr) => expect(crore(lakh)).toBe(cr));

  it("adds the rupee sign and unit", () => expect(formatCr(700)).toBe("₹7 Cr"));
});

describe("parsing a typed bid", () => {
  it.each([
    ["6.5", 650],
    ["6.50", 650],
    [" 7 ", 700],
    ["₹7", 700],
    ["7cr", 700],
    ["7 Cr", 700],
    ["0.3", 30],
    ["12.25", 1225],
  ])("%j -> %i lakh", (input, lakh) => expect(parseCrInput(input)).toBe(lakh));

  it.each(["", "abc", "6.555", "-1", "0", "1e3", "6,5", "1000"])("rejects %j", (input) =>
    expect(parseCrInput(input)).toBeNull(),
  );
});

describe("next bid", () => {
  const steps = [{ from_lakh: 0, step_lakh: 10 }, { from_lakh: 100, step_lakh: 25 }, { from_lakh: 400, step_lakh: 50 }];
  it("opens at the base price", () => expect(minNextBid(null, 200, steps)).toBe(200));
  it.each([[30, 40], [90, 100], [100, 125], [200, 225], [375, 400], [400, 450], [610, 660]])("%i -> %i", (now, next) =>
    expect(minNextBid(now, 30, steps)).toBe(next));
  it("does not depend on the order the steps arrive in", () => expect(minNextBid(400, 30, [...steps].reverse())).toBe(450));
});

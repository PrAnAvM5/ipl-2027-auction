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

describe("next minimum bid (mirrors the database)", () => {
  it("opens at the base price", () => expect(minNextBid(null, 200)).toBe(200));
  it("steps 0.25 Cr below 2 Cr", () => expect(minNextBid(30, 30)).toBe(55));
  it("steps 0.5 Cr from 2 Cr up", () => expect(minNextBid(200, 200)).toBe(250));
  it("switches step exactly at the threshold", () => {
    expect(minNextBid(175, 30)).toBe(200);
    expect(minNextBid(200, 30)).toBe(250);
  });
});

import { describe, expect, it } from "vitest";
import { parseFixtures, writeFixtures } from "../../src/lib/season/fixtures.ts";
import { readForecast } from "../../src/lib/season/forecast.ts";
import { explainTrade, forecastReminder, gives, priceDifference, type Side, type Trade, tradeProblem } from "../../src/lib/season/trades.ts";
import { fullTime, shortTime } from "../../src/lib/when.ts";

const p = (n: number, os = 0, price = 100) => Array.from({ length: n }, (_, i) => ({ is_overseas: i < os, price }));
const side = (over: Partial<Side> = {}): Side => ({ code: "RR", purse: 300, squad: 20, overseas: 4, out: p(1), money: 0, ...over });

describe("an offer", () => {
  it("may be money alone for a player", () => {
    expect(tradeProblem(side({ squad: 17, out: [], money: 300 }), side({ code: "GT", squad: 19 }))).toBeNull();
  });
  it("may be uneven, with money from one side", () => {
    expect(tradeProblem(side({ out: p(3) }), side({ code: "GT", money: 100 }))).toBeNull();
  });
  it("says what is wrong", () => {
    const say = (a: Partial<Side>, b: Partial<Side> = {}) => tradeProblem(side(a), side({ code: "GT", ...b }));
    expect(say({ out: [] }, { out: [] })).toBe("Pick at least one player.");
    expect(say({ out: [] })).toBe("RR gives nothing yet. Add a player or money.");
    expect(say({ money: null })).toContain("Type the money");
    expect(say({ money: 301 })).toBe("RR would pay ₹3.01 Cr and has only ₹3 Cr left.");
    expect(say({ purse: 0, money: 1 })).toBe("RR would pay ₹0.01 Cr and has only ₹0 Cr left.");
    expect(say({}, { money: 400 })).toBe("GT would pay ₹4 Cr and has only ₹3 Cr left.");
    expect(say({ money: 5 }, { money: 5 })).toContain("Only one team");
    expect(say({ squad: 25 }, { out: p(2) })).toBe("RR would have more than 25 players.");
    expect(say({ squad: 25 })).toBeNull();
    expect(say({ overseas: 8 }, { out: p(1, 1) })).toBe("RR would have more than 8 overseas players.");
    expect(say({ overseas: 8, out: p(1, 1) }, { out: p(1, 1) })).toBeNull();
  });
  it("may leave a team under 18", () => {
    expect(tradeProblem(side({ squad: 14, out: [], money: 200 }), side({ code: "GT", squad: 18 }))).toBeNull();
  });
  it("settles the difference in price, and adds the extra money to it", () => {
    const [star, cheap] = [p(1, 0, 1100), p(1, 0, 500)];
    expect(priceDifference(side({ out: star }), side({ out: cheap }))).toBe(-600); // the other team pays 6 Cr
    expect(priceDifference(side({ out: cheap }), side({ out: [...star, ...cheap] }))).toBe(1100);
    expect(priceDifference(side({ out: [], money: 800 }), side({ out: star }))).toBe(0); // bought for money: only what they agreed
    const say = (a: Partial<Side>, b: Partial<Side>) => tradeProblem(side(a), side({ code: "GT", ...b }));
    expect(say({ out: star }, { out: cheap, purse: 599 })).toBe("GT would pay ₹6 Cr and has only ₹5.99 Cr left.");
    expect(say({ out: star }, { out: cheap, purse: 600 })).toBeNull();
    expect(say({ out: star }, { out: cheap, purse: 600, money: 50 })).toBe("GT would pay ₹6.5 Cr and has only ₹6 Cr left.");
    expect(say({ out: star, money: 100, purse: 0 }, { out: cheap, purse: 500 })).toBeNull(); // the extra comes off the difference
  });
  it("shows what each side hands over", () => {
    const t = { from_id: "a", to_id: "b", from_lakh: 0, to_lakh: 200, diff_lakh: -600, players: [{ id: 1, name: "X", giver_id: "a" }, { id: 2, name: "Y", giver_id: "b" }] } as Trade;
    expect([gives(t, "from"), gives(t, "to")]).toEqual([{ players: ["X"], lakh: 0, diff: 0 }, { players: ["Y"], lakh: 200, diff: 600 }]);
    expect(explainTrade("player_moved_on", "Virat Kohli")).toBe("Virat Kohli: This player isn’t with that team any more.");
    expect(explainTrade("???")).toContain("connection");
  });
});

describe("the forecast reminder", () => {
  const at = (s: string) => Date.parse(`${s}+05:30`);
  it("comes every second Monday, until a newer forecast is loaded", () => {
    const loaded = "2027-04-01T10:00:00+05:30";
    expect(forecastReminder(loaded, at("2027-04-11T23:59:00"))).toBeNull();
    expect(forecastReminder(loaded, at("2027-04-12T00:01:00"))).toBe(at("2027-04-12T00:00:00")); // 14 weeks after 4 January
    expect(forecastReminder("2027-04-12T09:00:00+05:30", at("2027-04-20T09:00:00"))).toBeNull();
    expect(forecastReminder("2026-12-01T09:00:00Z", at("2026-12-26T09:00:00"))).toBeNull();
  });
});

describe("times", () => {
  it("are short in the chat and complete on a trade", () => {
    const now = new Date("2027-04-07T18:00:00Z");
    expect(shortTime("2027-04-07T15:12:00Z", now, "Asia/Kolkata").replace(/\s/g, " ")).toBe("8:42 PM");
    expect(shortTime("2027-04-05T15:12:00Z", now, "Asia/Kolkata").replace(/\s/g, " ")).toBe("5 Apr, 8:42 PM");
    expect(fullTime("2027-04-07T15:12:00Z", "Asia/Kolkata").replace(/\s/g, " ")).toBe("Wed 7 Apr 2027, 8:42 PM");
  });
});

describe("saved files", () => {
  it("of fixtures can be loaded again", () => {
    const { rows } = parseFixtures("1, 27 Mar 2027, 7:30 PM, RCB v SRH, Bengaluru\n2, 28 Mar 2027, 3:30 PM, CSK v MI");
    const again = parseFixtures(writeFixtures(rows.map((r) => ({ ...r, starts_at: new Date(r.starts_at).toISOString() }))));
    expect(again).toEqual({ rows, problems: [] });
  });
  it("of a forecast can be loaded again", () => {
    const teams = [{ team: "RR", mean: 1, p10: 0, p90: 2, p_first: 1 }];
    const players = [{ team: "RR", player: "X", mean: 1, p10: 0, p90: 2, injury_risk: null }];
    expect(readForecast(JSON.stringify({ teams, players }), ["RR"])).toEqual({ ok: { teams, players } });
  });
});

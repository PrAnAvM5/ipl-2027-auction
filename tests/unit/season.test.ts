import { pageNumbers, standing } from "../../src/lib/season/season.ts";
import { describe, expect, it } from "vitest";
import { parseDate, parseFixtures, parseTime } from "../../src/lib/season/fixtures.ts";
import { readForecast } from "../../src/lib/season/forecast.ts";
import { closesAt, explainPoints, rankOf } from "../../src/lib/season/season.ts";

describe("fixture lists", () => {
  it.each(["27 Mar 2027", "Sat 27 March", "Mar 27, 2027", "27/03/2027", "2027-03-27", "27th Mar"])("reads the date %s", (s) => expect(parseDate(s)).toBe("2027-03-27"));
  it.each(["31 Feb", "hello", "7:30 PM", "12"])("refuses %s as a date", (s) => expect(parseDate(s)).toBeNull());
  it.each([["7:30 PM", "19:30"], ["3.30pm IST", "15:30"], ["19:30", "19:30"], ["12:00 PM", "12:00"]])("reads the time %s", (s, t) => expect(parseTime(s)).toBe(t));

  it("reads rows with separate or joined teams", () => {
    const { rows, problems } = parseFixtures("Match\tDate\tTime\tHome\tAway\tVenue\n1\tSat 27 Mar\t7:30 PM\tRCB\tSRH\tBengaluru\nMatch 2, Sun, 28 Mar 2027, 3:30 PM, Chennai Super Kings vs MI, Chepauk, Chennai");
    expect(problems).toEqual([]);
    expect(rows).toEqual([
      { match_no: 1, home: "RCB", away: "SRH", starts_at: "2027-03-27T19:30:00+05:30", venue: "Bengaluru" },
      { match_no: 2, home: "CSK", away: "MI", starts_at: "2027-03-28T15:30:00+05:30", venue: "Chepauk, Chennai" },
    ]);
  });
  it("points at lines it can't use", () =>
    expect(parseFixtures("1,27 Mar,7:30 PM,RCB,SRH\n1,28 Mar,7:30 PM,CSK,MI\n3,28 Mar,CSK,MI\n4,29 Mar,7:30 PM,TBD,MI\n5,7:30 PM,CSK,MI\nblah").problems.map((p) => p.line)).toEqual([2, 3, 4, 5, 6]));
});

describe("the forecast file", () => {
  const team = { team: "RR", mean: 9000, p10: 8000, p90: 10000, p_first: 0.4, avg_rank: 2 };
  const player = { team: "RR", player: "Marcus Stoinis (replaces Marco Jansen)", mean: 300, p10: 100, p90: 500, price_cr: 3 };
  const file = (o: object = {}) => JSON.stringify({ scenarios: { base: { leaderboard: [team, { ...team, team: "GT" }] } }, players: [player], ...o });
  it("keeps only what the app shows", () => {
    const r = readForecast(file(), ["GT", "RR"]);
    expect(r).toMatchObject({ ok: { players: [{ team: "RR", player: "Marcus Stoinis", mean: 300, p10: 100, p90: 500, injury_risk: null }] } });
    expect("ok" in r && r.ok.teams[0]).toEqual({ team: "RR", mean: 9000, p10: 8000, p90: 10000, p_first: 0.4 });
  });
  it("explains a wrong file", () => {
    expect(readForecast("team,mean", ["GT", "RR"])).toHaveProperty("error");
    expect(readForecast("{}", ["GT", "RR"])).toHaveProperty("error");
    expect(readForecast("null", ["GT", "RR"])).toHaveProperty("error");
    expect(readForecast(file(), ["GT", "RR", "CSK"])).toHaveProperty("error");
    expect(readForecast(file({ players: [{ ...player, mean: "x" }] }), ["GT", "RR"])).toHaveProperty("error");
  });
});

describe("the table", () => {
  const row = (points: number) => ({ participant_id: String(points), points, last_day_points: 0, surges_left: 5, kills_left: 1, out: false });
  it("shares a rank when level", () => {
    const rows = [row(10), row(8), row(8), row(3)];
    expect(rows.map((_, i) => rankOf(rows, i))).toEqual([1, 2, 2, 4]);
  });
  it("closes the cards an hour before the start", () => expect(closesAt("2027-03-27T19:30:00+05:30").toISOString()).toBe("2027-03-27T13:00:00.000Z"));
  it("says where points came from", () => expect(explainPoints({ duck: -2, runs: 12, lineup: 4 })).toBe("played 4, runs 12, duck -2"));
});

describe("the matches page", () => {
  it("shows the first, the last and the pages around the current one", () => {
    expect(pageNumbers(1, 1)).toEqual([1]);
    expect(pageNumbers(1, 10)).toEqual([1, 2, 0, 10]);
    expect(pageNumbers(5, 10)).toEqual([1, 0, 4, 5, 6, 0, 10]);
    expect(pageNumbers(3, 4)).toEqual([1, 2, 3, 4]);
  });
  it("calls a match final only when nobody is missing", () => {
    const m = { status: "done", provisional: false, gaps: [], late: false } as Parameters<typeof standing>[0];
    expect(standing(m)).toBe("final");
    expect(standing({ ...m, gaps: [{}] as never })).toBe("incomplete");
    expect(standing({ ...m, provisional: true })).toBe("provisional");
    expect(standing({ ...m, status: "scheduled" })).toBe("soon");
    expect(standing({ ...m, status: "scheduled", late: true })).toBe("late");
    expect(standing({ ...m, status: "abandoned", late: true })).toBe("abandoned");
  });
});

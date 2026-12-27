import { describe, expect, it } from "vitest";
import { toFetch } from "../../src/lib/scoring/cards.ts";
import { linkNames, type Scorecard, toProvisional } from "../../src/lib/scoring/scorecard.ts";
import { provisionalLine } from "../../src/lib/season/season.ts";

const who = (id: number, name: string, ipl_team: string, role = "Batter") => ({ id, name, ipl_team, role, cricsheet_id: null });
const league = [who(1, "Virat Kohli", "RCB"), who(2, "Phil Salt", "RCB", "Wicketkeeper"), who(3, "Josh Hazlewood", "RCB", "Bowler"), who(4, "Shubman Gill", "GT"), who(5, "Rashid Khan", "GT", "Bowler"), who(6, "Jos Buttler", "GT", "Wicketkeeper"), who(7, "Rashid Khan", "MI")];
const bat = (name: string, r: number, b: number, text: string, f = 0, s = 0) => ({ batsman: { name }, r, b, "4s": f, "6s": s, "dismissal-text": text });
const card = (): Scorecard => ({
  name: "Royal Challengers Bengaluru vs Gujarat Titans, 12th Match, Indian Premier League 2027", dateTimeGMT: "2027-04-05T14:00:00", teams: ["Royal Challengers Bengaluru", "Gujarat Titans"], matchEnded: true,
  score: [{ r: 60, w: 3, o: 2, inning: "Royal Challengers Bengaluru Inning 1" }, { r: 40, w: 3, o: 2.3, inning: "Gujarat Titans Inning 1" }],
  scorecard: [
    { inning: "Royal Challengers Bengaluru Inning 1", batting: [bat("Virat Kohli", 50, 20, "lbw b Rashid Khan", 5, 2), bat("Philip Salt", 0, 1, "c (sub)Jos Buttler b Rashid Khan"), bat("Josh Hazlewood", 2, 3, "run out (Shubman Gill)")], bowling: [{ bowler: { name: "Rashid Khan" }, o: 2, m: 0, r: 56, w: 2 }] },
    { inning: "Gujarat Titans Inning 1", batting: [bat("Shubman Gill", 20, 12, "c and b Josh Hazlewood"), bat("Jos Buttler", 10, 5, "st Philip Salt b Josh Hazlewood"), bat("Rashid Khan", 5, 4, "run out (Virat Kohli/Philip Salt)")], bowling: [{ bowler: { name: "Josh Hazlewood" }, o: 2.3, m: 1, r: 34, w: 2 }] },
  ],
});
const points = (c = card()) => { const r = toProvisional(c, league); if ("problem" in r) throw new Error(r.problem); return r; };

describe("a scorecard as provisional points", () => {
  it("counts everything but dot balls", () => {
    const { match, unknown } = points();
    expect(unknown).toEqual([]);
    expect(match).toMatchObject({ date: "2027-04-05", teams: ["RCB", "GT"], stage: null });
    const p = Object.fromEntries(match.players.map((x) => [x.player_id, x.breakdown]));
    expect(p[1]).toEqual({ lineup: 4, runs: 50, boundaries: 32, milestone: 8, strike_rate: 6, run_outs: 6 });
    expect(p[2]).toEqual({ lineup: 4, duck: -2, stumpings: 12, run_outs: 6 });
    expect(p[3]).toEqual({ lineup: 4, runs: 2, wickets: 60, maidens: 12, economy: -6, catches: 8 });
    expect(p[4]).toEqual({ lineup: 4, runs: 20, strike_rate: 4, run_outs: 12 }); // alone on the ball: a direct hit
    expect(p[5]).toEqual({ lineup: 4, runs: 5, wickets: 60, bowled_lbw: 8, economy: -6 });
    expect(p[6]).toEqual({ lineup: 4, runs: 10 }); // his catch as a substitute earns nothing
    expect(p[7]).toBeUndefined(); // the same name in another IPL team
  });
  it("waits while the card is unfinished or doesn't add up", () => {
    const but = (f: (c: Scorecard) => void) => { const c = card(); f(c); return toProvisional(c, league); };
    expect(but((c) => { c.matchEnded = false; })).toEqual({ problem: "not finished" });
    expect(but((c) => { c.scorecard = []; })).toEqual({ problem: "0 innings" });
    expect(but((c) => { c.score![1].o = 20; })).toHaveProperty("problem", expect.stringContaining("overs"));
    expect(but((c) => { c.scorecard![0].batting!.pop(); })).toHaveProperty("problem", expect.stringContaining("wickets"));
    expect(but((c) => { c.teams[0] = "Kochi Tuskers"; })).toHaveProperty("problem", expect.stringContaining("unknown teams"));
  });
  it("links other spellings, but never guesses between two", () => {
    const kkr = [who(1, "Varun Chakravarthy", "KKR"), who(2, "Auqib Nabi", "KKR"), who(3, "Rahul Kumar", "KKR"), who(4, "Rahul Kumaar", "KKR"), who(5, "Nitish Kumar Reddy", "KKR")];
    const { ids, unknown } = linkNames(["Varun Chakaravarthy", "Auqib Nabi Dar", "Rahul Kumarr", "Nitish Reddy", "Travis Head"], kkr);
    expect([...ids].map(([n, p]) => [n, p.id])).toEqual([["Varun Chakaravarthy", 1], ["Auqib Nabi Dar", 2], ["Nitish Reddy", 5]]);
    expect(unknown).toEqual(["Rahul Kumarr", "Travis Head"]);
  });
});

it("asks for a scorecard once, only after the match, and gives up after three tries", () => {
  const now = Date.parse("2027-04-05T18:30:00Z"), m = (id: string, dateTimeGMT: string, matchEnded = true) => ({ id, name: id, dateTimeGMT, matchEnded });
  const list = [m("late", "2027-04-05T14:00:00"), m("early", "2027-04-05T10:00:00"), m("on", "2027-04-05T14:00:00", false), m("had", "2027-04-04T14:00:00"), m("old", "2027-04-01T14:00:00"), m("empty", "2027-04-04T10:00:00"), m("next", "2027-04-06T14:00:00")];
  expect(toFetch(list, now, (id) => id === "had", { empty: 3, late: 1 }).map((x) => x.id)).toEqual(["early", "late"]);
});

it("says which matches are provisional", () => {
  const m = (match_no: number | null, stage: string | null = null) => ({ match_no, stage, home: "RCB", away: "GT" });
  expect(provisionalLine([])).toBeNull();
  expect(provisionalLine(undefined)).toBeNull();
  expect(provisionalLine([m(12)])).toMatch(/^Provisional score for Match 12, RCB v GT\. Dot balls/);
  expect(provisionalLine([m(null, "Final"), m(3)])).toContain("Final, RCB v GT; Match 3, RCB v GT");
  expect(provisionalLine([m(1), m(2), m(3), m(4)])).toContain("the last 4 matches");
});

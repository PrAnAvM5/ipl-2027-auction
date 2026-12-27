import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { type CricsheetMatch, type Delivery, type Line, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { toImport } from "../../src/lib/scoring/import.ts";

const zero: Line = { id: "x", name: "X", runs: 0, balls: 0, fours: 0, sixes: 0, out: false, legal_balls: 0, conceded: 0, dots: 0, maidens: 0, wickets: 0, bowled_lbw: 0, catches: 0, stumpings: 0, direct_run_outs: 0, shared_run_outs: 0 };
const b = (l: Partial<Line>, role = "Batter") => score({ ...zero, ...l }, role).breakdown;

describe("Dream11 T20 points", () => {
  it("gives 4 just for playing", () => expect(score(zero, "Batter").points).toBe(4));

  it.each([[24, undefined], [25, 4], [49, 4], [50, 8], [74, 8], [75, 12], [99, 12], [100, 16], [150, 16]])("%i runs: only the highest milestone, %s", (runs, bonus) =>
    expect(b({ runs }).milestone).toBe(bonus));

  it("adds 4 per four and 6 per six on top of the runs", () => expect(b({ runs: 14, fours: 2, sixes: 1 })).toMatchObject({ runs: 14, boundaries: 14 }));

  it("takes 2 for a duck, but not from a bowler, or a batter who was never out", () => {
    expect(b({ out: true, balls: 1 }).duck).toBe(-2);
    expect(b({ out: true, balls: 1 }, "Bowler").duck).toBeUndefined();
    expect(b({ out: false, balls: 1 }).duck).toBeUndefined();
  });

  it.each([[180, 6], [170, 4], [151, 4], [150, 2], [130, 2], [129, undefined], [71, undefined], [70, -2], [60, -2], [59, -4], [50, -4], [49, -6]])(
    "strike rate %i gives %s", (runs, pts) => expect(b({ runs, balls: 100 }).strike_rate).toBe(pts));
  it("ignores strike rate under 10 balls and for bowlers", () => {
    expect(b({ runs: 30, balls: 9 }).strike_rate).toBeUndefined();
    expect(b({ runs: 1, balls: 20 }, "Bowler").strike_rate).toBeUndefined();
  });

  it.each([[19, 6], [20, 4], [23, 4], [24, 2], [28, 2], [29, undefined], [39, undefined], [40, -2], [44, -2], [45, -4], [48, -4], [49, -6]])(
    "%i runs off 4 overs gives economy %s", (conceded, pts) => expect(b({ conceded, legal_balls: 24 }).economy).toBe(pts));
  it("ignores economy under 2 overs", () => expect(b({ conceded: 0, legal_balls: 11 }).economy).toBeUndefined());

  it("pays wickets, hauls, bowled/LBW, dots and maidens", () => {
    expect(b({ wickets: 5, bowled_lbw: 2, dots: 12, maidens: 1 })).toEqual({ lineup: 4, wickets: 150, bowled_lbw: 16, wicket_bonus: 12, dots: 12, maidens: 12 });
    expect(b({ wickets: 3 }).wicket_bonus).toBe(4);
    expect(b({ wickets: 4 }).wicket_bonus).toBe(8);
  });
  it("pays fielding, with one bonus from three catches up", () => {
    expect(b({ catches: 2 }).catches).toBe(16);
    expect(b({ catches: 3 }).catches).toBe(28);
    expect(b({ catches: 6 }).catches).toBe(52);
    expect(b({ stumpings: 1, direct_run_outs: 1, shared_run_outs: 1 })).toMatchObject({ stumpings: 12, run_outs: 18 });
  });
});

const ball = (over: Partial<Delivery> & { r?: number }): Delivery => ({ batter: "A", bowler: "B", runs: { batter: over.r ?? 0, extras: 0, total: over.r ?? 0 }, ...over });
const match = (deliveries: Delivery[], extra: object = {}): CricsheetMatch => ({
  meta: { revision: 1, created: "" },
  info: { dates: ["2027-04-01"], season: "2027", teams: ["Chennai Super Kings", "Mumbai Indians"], outcome: {}, players: { "Chennai Super Kings": ["A", "A2"], "Mumbai Indians": ["B", "F", "G"] }, registry: { people: { A: "a", A2: "a2", B: "b", F: "f", G: "g" } } },
  innings: [{ team: "Chennai Super Kings", overs: [{ over: 0, deliveries }], ...extra }],
});
const line = (m: CricsheetMatch, n: string) => statLines(m).find((l) => l.name === n)!;

describe("reading the balls", () => {
  it("charges wides and no-balls to the bowler, but not byes, and wides aren't faced", () => {
    const m = match([
      ball({ extras: { wides: 1 }, runs: { batter: 0, extras: 1, total: 1 } }), ball({ extras: { noballs: 1 }, runs: { batter: 4, extras: 1, total: 5 } }),
      ball({ extras: { legbyes: 2 }, runs: { batter: 0, extras: 2, total: 2 } }), ball({ extras: { byes: 4 }, runs: { batter: 0, extras: 4, total: 4 } }), ball({ r: 1 }), ball({}),
    ]);
    expect(line(m, "A")).toMatchObject({ runs: 5, balls: 5, fours: 1 });
    expect(line(m, "B")).toMatchObject({ conceded: 7, legal_balls: 4, dots: 3, maidens: 0 });
  });
  it("counts a maiden despite byes, but not one with a wide, or an unfinished over", () => {
    const six = Array.from({ length: 6 }, () => ball({}));
    expect(line(match([...six.slice(1), ball({ extras: { byes: 1 }, runs: { batter: 0, extras: 1, total: 1 } })]), "B").maidens).toBe(1);
    expect(line(match([...six, ball({ extras: { wides: 1 }, runs: { batter: 0, extras: 1, total: 1 } })]), "B").maidens).toBe(0);
    expect(line(match(six.slice(1)), "B").maidens).toBe(0);
  });
  it("gives an all-run or overthrown four no boundary bonus", () =>
    expect(line(match([ball({ runs: { batter: 4, extras: 0, total: 4, non_boundary: true } })]), "A")).toMatchObject({ runs: 4, fours: 0 }));
  it("sorts out who gets a dismissal", () => {
    const w = (kind: string, fielders?: { name?: string; substitute?: boolean }[]) => ball({ wickets: [{ kind, player_out: "A", fielders }] });
    const of = (d: Delivery) => ({ b: line(match([d]), "B"), f: line(match([d]), "F"), g: line(match([d]), "G"), a: line(match([d]), "A") });
    expect(of(w("caught", [{ name: "F" }]))).toMatchObject({ b: { wickets: 1 }, f: { catches: 1 }, a: { out: true } });
    expect(of(w("caught and bowled")).b).toMatchObject({ wickets: 1, catches: 1 });
    expect(of(w("lbw")).b).toMatchObject({ wickets: 1, bowled_lbw: 1 });
    expect(of(w("run out", [{ name: "F" }]))).toMatchObject({ b: { wickets: 0 }, f: { direct_run_outs: 1 } });
    expect(of(w("run out", [{ name: "F" }, { name: "G" }]))).toMatchObject({ f: { shared_run_outs: 1 }, g: { shared_run_outs: 1 } });
    expect(of(w("run out", [{ name: "Z", substitute: true }, { name: "G" }]))).toMatchObject({ g: { shared_run_outs: 1, direct_run_outs: 0 } });
    expect(of(w("caught", [{ name: "Z", substitute: true }])).b.wickets).toBe(1);
    expect(of(w("retired hurt")).a.out).toBe(false);
  });
  it("ignores a Super Over", () => expect(line(match([ball({ r: 6 })], { super_over: true }), "A").runs).toBe(0));
});

describe("a real match: the IPL 2026 final", () => {
  const m = JSON.parse(readFileSync("tests/fixtures/ipl_2026_final.json", "utf8")) as CricsheetMatch;
  const league = readFileSync("data/cricsheet_ids.csv", "utf8").trim().split("\n").slice(1).map((l, i) => {
    const [name, id] = l.split(",");
    return { id: i + 1, name, role: ["Rasikh Salam Dar", "Kagiso Rabada"].includes(name) ? "Bowler" : "Batter", ipl_team: "", cricsheet_id: id || null };
  });
  const out = toImport("1", m, league);
  const pts = (n: string) => out.players.find((p) => p.player_id === league.find((l) => l.name === n)!.id)?.points;
  it("scores Kohli's 75 off 42 with nine fours and three sixes", () => expect(pts("Virat Kohli")).toBe(4 + 75 + 9 * 4 + 3 * 6 + 12 + 6));
  it("scores Rasikh's 3 for 27 with 8 dots and a catch", () => expect(pts("Rasikh Salam Dar")).toBe(4 + 90 + 4 + 8 + 2 + 8));
  it("recognises everyone, by id", () => {
    expect(out).toMatchObject({ date: "2026-05-31", teams: ["GT", "RCB"], abandoned: false, unlinked: [] });
    expect(out.players).toHaveLength(24);
  });
  it("lists a player it doesn't know instead of dropping him quietly", () =>
    expect(toImport("1", m, league.filter((l) => l.name !== "Virat Kohli")).unlinked).toEqual([{ id: "ba607b88", name: "V Kohli", team: "RCB", maybe: [] }]));
  it("points at the player it could be, unless he is linked to someone else", () => {
    const without = (id: string | null) => toImport("1", m, league.map((l) => ({ ...l, ipl_team: "RCB", ...(l.name === "Virat Kohli" ? { cricsheet_id: id } : {}) }))).unlinked;
    const kohli = league.find((l) => l.name === "Virat Kohli")!.id;
    expect(without(null)).toEqual([{ id: "ba607b88", name: "V Kohli", team: "RCB", maybe: [kohli] }]);
    expect(without("somebody-else")[0].maybe).toEqual([]);
    expect(out.headcount).toEqual({ RCB: 12, GT: 12 });
  });
});

describe("against Dream11's own IPL 2026 page", () => {
  const best = JSON.parse(readFileSync("tests/fixtures/dream11_ipl_2026.json", "utf8")).best as [string, number, Partial<Line>][];
  it.each(best)("%s: %i points", (_, points, did) => expect(score({ ...zero, ...did }, "Batter").points).toBe(points));
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { matchPlayer, parsePrice, parseResults, totals } from "../../src/lib/results.ts";

// The real list, so matching is tested against the names it will actually meet.
const players = readFileSync("data/players_2027.csv", "utf8").trim().split("\n").slice(1).map((l, i) => {
  const c = l.split(",");
  return { id: i + 1, name: c[0], is_overseas: c[4] === "True" };
});
const teams = ["CSK", "GT", "KKR", "LSG", "PBKS", "RCB", "RR", "SRH"];
const parse = (t: string) => parseResults(t, players, teams);
const short = (t: string) => parse(t).rows.map((r) => `${r.player.name}|${r.team}|${r.price_lakh}|${r.via}`);

describe("prices", () => {
  it.each([["14.5", 1450], ["₹14.5 Cr", 1450], ["12.25", 1225], ["0.3", 30], ["30L", 30], ["30 lakh", 30], ["0", 0]])("%s", (t, v) =>
    expect(parsePrice(t)).toBe(v));
  it.each(["", "abc", "-2", "1.2345", "CSK"])("rejects %j", (t) => expect(parsePrice(t)).toBeNull());
});

describe("names", () => {
  const found = (t: string) => {
    const m = matchPlayer(t, players);
    return "player" in m ? m.player.name : m;
  };
  it("matches every player on the official list to himself", () => {
    for (const p of players) expect(found(p.name)).toBe(p.name);
  });
  it("accepts case, spacing, initials and small slips when only one player fits", () => {
    expect(found("ruturaj gaikwad")).toBe("Ruturaj Gaikwad");
    expect(found("Surya Kumar Yadav")).toBe("Suryakumar Yadav");
    expect(found("R Gaikwad")).toBe("Ruturaj Gaikwad");
    expect(found("Ruturaj Gaikwaad")).toBe("Ruturaj Gaikwad");
  });
  it("never guesses when it isn't clear", () => {
    expect(found("Singh")).toHaveProperty("near");
    expect(found("Virat")).toHaveProperty("near");
    expect(found("Sachin Tendulkar")).toHaveProperty("near");
  });
});

describe("pasted rows", () => {
  it("reads a sheet with a header, in any column order, with extra columns", () => {
    expect(short("S.No\tTeam\tPlayer Name\tRole\tPrice (Cr)\tHow\n1\tCSK\tSuryakumar Yadav\tBatter\t14.5\tMarquee\n2\tRR\tBen Stokes\tAll-rounder\t9\t")).toEqual([
      "Suryakumar Yadav|CSK|1450|marquee", "Ben Stokes|RR|900|auction",
    ]);
  });
  it("reads rows without a header, full team names and blank lines", () => {
    expect(short("Ben Stokes, Rajasthan Royals, 9 Cr\n\n30L, gt, Siddharth Joon, retained")).toEqual([
      "Ben Stokes|RR|900|auction", "Siddharth Joon|GT|30|retained",
    ]);
  });
  it("points at each line that needs fixing", () => {
    const { rows, problems } = parse(
      ["Ben Stokes,RR,9", "Ben Stokes,GT,8", "Nobody Atall,RR,1", "Rohit Sharma,MI,5", "Rohit Sharma,XYZ,5", "Rohit Sharma,RR", "Rohit Sharma,RR,1450", "1,Rohit Sharma,RR,5"].join("\n"),
    );
    expect(rows).toHaveLength(1);
    expect(problems.map((p) => p.line)).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(problems[0].text).toContain("already on line 1");
    expect(problems[2].text).toContain("MI isn’t in this league");
    expect(problems[5].text).toContain("more than a whole purse");
    expect(problems[6].text).toContain("which column is which");
  });
  it("shows which names were read differently from what was typed", () => {
    expect(parse("R Gaikwad,CSK,12.5").rows[0]).toMatchObject({ typed: "R Gaikwad", player: { name: "Ruturaj Gaikwad" } });
    expect(parse("Ruturaj Gaikwad,CSK,12.5").rows[0].typed).toBeNull();
  });
  it("adds up each team and flags limits", () => {
    const overseas = players.filter((p) => p.is_overseas).slice(0, 9).map((p) => `${p.name},RR,1`).join("\n");
    const t = totals(parse(`${overseas}\nRohit Sharma,GT,120\nTilak Varma,GT,1`).rows, teams);
    expect(t.find((x) => x.team === "RR")).toMatchObject({ players: 9, overseas: 9, spent: 900, problem: "more than 8 overseas", short: true });
    expect(t.find((x) => x.team === "GT")).toMatchObject({ problem: "over ₹120 Cr" });
    expect(t.find((x) => x.team === "CSK")).toMatchObject({ players: 0, problem: null, short: true });
  });
});

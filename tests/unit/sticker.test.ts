import { statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FRANCHISES } from "../../src/lib/franchises";
import { figuresOf, fullSeason, longFigures } from "../../src/lib/room/figures";
import { lookOf, shortName, splitName } from "../../src/lib/sticker";

const names = readFileSync("data/players_2027.csv", "utf8").trim().split("\n").slice(1).map((l) => l.split(",")[0]);

describe("stickers", () => {
  it("gives a player the same sticker every time, and his own team's shirt", () => {
    expect(lookOf("Virat Kohli", "Batter", "RCB")).toEqual(lookOf("Virat Kohli", "Batter", "RCB"));
    for (const f of FRANCHISES) expect(lookOf("Virat Kohli", "Batter", f.code).shirt).toBe(f.colour);
  });
  it("draws the role, and copes without a role or a team", () => {
    expect(["Batter", "Bowler", "Wicketkeeper", "All-rounder"].map((r) => lookOf("A B", r).head)).toEqual(["helmet", "band", "keeper", "cap"]);
    expect(lookOf("A B")).toMatchObject({ head: "cap", shirt: "#8b93b8" });
  });
  it("never puts a shirt on a background of the same colour", () => {
    for (const n of names) for (const f of FRANCHISES) expect(lookOf(n, null, f.code).backdrop.toLowerCase()).not.toBe(f.colour.toLowerCase());
  });
  it("never hides a cap in the background either", () => {
    for (const n of names) for (const f of FRANCHISES) { const l = lookOf(n, null, f.code); expect(l.backdrop.toLowerCase()).not.toBe(l.cap.toLowerCase()); }
  });
  it("shows whole names, so two Sharmas can be told apart", () => {
    expect(splitName("Rohit Sharma")).toEqual({ first: "Rohit", last: "Sharma" });
    expect(splitName("Quinton de Kock")).toEqual({ first: "Quinton", last: "de Kock" });
    expect(splitName("Naveen")).toEqual({ first: "", last: "Naveen" });
    for (const n of names) expect([splitName(n).first, splitName(n).last].filter(Boolean).join(" ")).toBe(n);
  });
  it.each([["Josh Hazlewood", "Josh"], ["Virat Kohli", "Kohli"], ["Ruturaj Gaikwad", "Gaikwad"], ["Livingstone", "Livingstone"]])("shortens %s to %s", (n, s) => expect(shortName(n)).toBe(s));
});

describe("last season's figures", () => {
  it("reads a row with its season, and says nothing about someone without one", () => {
    const rows = { "A Bowler": ["SMAT 2026", 14, 12, null, 19, 8.25] } as never;
    expect(figuresOf("A Bowler", rows)).toEqual({ season: "SMAT 2026", matches: 14, runs: 12, strike_rate: null, wickets: 19, economy: 8.25 });
    expect(figuresOf("Nobody", rows)).toBeNull();
    expect(figuresOf("toString", rows)).toBeNull();
    expect([fullSeason("SMAT 2026"), fullSeason("IPL 2024")]).toEqual(["Syed Mushtaq Ali Trophy 2026", "IPL 2024"]);
  });
});

describe("sounds", () => {
  it("are all there, and small enough for a phone on mobile data", () => {
    const sizes = ["walk-out", "bid", "tick", "next", "sold", "unsold"].map((f) => statSync(`public/sounds/${f}.mp3`).size);
    expect(Math.min(...sizes)).toBeGreaterThan(1000);
    expect(sizes.reduce((a, b) => a + b)).toBeLessThan(300_000);
  });
});

it("writes a player's last season out in full, both figures for an all-rounder", () => {
  expect(longFigures("Suryakumar Yadav", "Batter")).toMatch(/^\d+ runs, IPL 20\d\d$/);
  expect(longFigures("Rashid Khan", "Bowler")).toMatch(/^\d+ wickets, /);
  expect(longFigures("Shivam Dube", "All-rounder")).toMatch(/^\d+ runs, \d+ wickets?, /);
  expect(longFigures("Nobody Known", "Batter")).toBeNull();
});

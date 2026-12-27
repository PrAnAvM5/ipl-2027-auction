import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FRANCHISES } from "../../src/lib/franchises.ts";
import { AI_INSTRUCTIONS, checkTeams, readSquads, retentionPrices, rtmLeft, toLoad } from "../../src/lib/squads.ts";

const players = readFileSync("data/players_2027.csv", "utf8").trim().split("\n").slice(1).map((l, i) => {
  const c = l.split(",");
  return { id: i + 1, name: c[0], is_overseas: /^(true|yes|1)$/i.test(c[4]), is_capped: /^(true|yes|1)$/i.test(c[5]) };
});
const teams = FRANCHISES.map((f) => f.code as string);
const read = (x: unknown) => readSquads(typeof x === "string" ? x : JSON.stringify(x), players, teams);
const short = (x: unknown) => read(x).teams.map((t) => `${t.code}: ${t.players.map((p) => `${p.player.name} ${p.via} ${p.price_lakh}`).join(", ")}`);
const samson = { name: "Sanju Samson", type: "retained" };

describe("squad files", () => {
  it("reads the format we show, and what the app itself saves", () => {
    const f = read({ app: "IPL 2027 Auction", game: "Game 2", teams: { CSK: { rtm: 4, players: [{ ...samson, price: 18, capped: true, overseas: false, role: "Wicketkeeper", ipl_team: "CSK" }, { name: "Ben Stokes", type: "auction", price: 9.25 }] }, GT: { rtm: 6, players: [] } }, marquee: ["Rishabh Pant"] });
    expect(f.problems).toEqual([]);
    expect(f.teams.map((t) => [t.code, t.rtm, t.players.length])).toEqual([["CSK", 4, 2], ["GT", 6, 0]]);
    expect(f.marquee?.map((p) => p.name)).toEqual(["Rishabh Pant"]);
    expect(toLoad(f).teams.CSK).toMatchObject({ rtm: 4, players: [{ via: "retained", price_lakh: 1800 }, { via: "auction", price_lakh: 925 }] });
  });

  it.each([
    ["teams as lists", { teams: { CSK: [samson] } }],
    ["no wrapper, full names", { "Chennai Super Kings": [samson] }],
    ["a flat list", [{ team: "csk", player: "Sanju Samson", how: "Retained" }]],
    ["grouped by kind", { teams: { CSK: { retained: ["Sanju Samson"] } } }],
    ["a retentions block", { retentions: { CSK: ["Sanju Samson"] } }],
    ["a list of teams", { teams: [{ team: "CSK", players: [samson] }] }],
    ["retained: true", { CSK: [{ name: "Sanju Samson", retained: true }] }],
  ])("reads %s", (_, x) => expect(short(x)).toEqual(["CSK: Sanju Samson retained null"]));

  it("finds the JSON inside a chatty AI answer", () =>
    expect(short(`Sure! Here it is:\n\`\`\`json\n${JSON.stringify({ CSK: [samson] })}\n\`\`\`\nAnything else?`)).toEqual(["CSK: Sanju Samson retained null"]));
  it("still reads rows from a spreadsheet", () =>
    expect(short("Player\tTeam\tPrice\tHow\nBen Stokes\tRR\t9\tMarquee")).toEqual(["RR: Ben Stokes marquee 900"]));
  it("reads prices written as text", () =>
    expect(short({ CSK: [{ name: "Ben Stokes", price: "₹9.25 Cr" }, { name: "Siddharth Joon", price: "30 lakh" }] })).toEqual(["CSK: Ben Stokes auction 925, Siddharth Joon auction 30"]));

  it("says what is wrong instead of guessing", () => {
    const p = (x: unknown) => read(x).problems.join(" | ");
    expect(p('{"teams": {"CSK": [')).toContain("isn’t complete JSON");
    expect(p({ teams: { XYZ: [] } })).toContain("“XYZ” isn’t a team");
    expect(p({ CSK: [{ name: "Nobody Atall", price: 1 }] })).toContain("not in the IPL 2027 list");
    expect(p({ CSK: [{ name: "Ben Stokes" }] })).toContain("no price");
    expect(p({ CSK: [{ name: "Ben Stokes", price: "lots" }] })).toContain("can’t read the price");
    expect(p({ CSK: [{ name: "Ben Stokes", price: 925 }] })).toContain("more than a whole purse");
    expect(p({ CSK: [samson], GT: [samson] })).toContain("twice (CSK and GT)");
    expect(p({ CSK: [{ name: "Ben Stokes", type: "gift", price: 1 }] })).toContain("should be retained");
    expect(p({ CSK: { rtm: 9, players: [] } })).toContain("RTM");
    expect(p({ hello: 1 })).toContain("no teams");
    expect(read("")).toEqual({ teams: [], marquee: null, problems: [] });
  });
  it("shows which names it read differently", () => expect(read({ CSK: [{ name: "R Gaikwad", price: 1 }] }).teams[0].players[0]).toMatchObject({ typed: "R Gaikwad", player: { name: "Ruturaj Gaikwad" } }));

  it("fills in fixed retention prices and spots teams over a limit", () => {
    const capped = players.filter((p) => p.is_capped && !p.is_overseas).slice(0, 5);
    expect(retentionPrices([...capped, { is_capped: false }])).toEqual([1800, 1400, 1100, 1800, 1400, 400]);
    expect(checkTeams(read({ CSK: { retained: capped.map((p) => p.name) } }))[0]).toMatchObject({ players: 5, retained: 5, left: 12000 - 7500, problem: null });
    const os = players.filter((p) => p.is_overseas).slice(0, 9).map((p) => ({ name: p.name, price: 1 }));
    expect(checkTeams(read({ CSK: os }))[0].problem).toBe("more than 8 overseas");
    expect(checkTeams(read({ CSK: [{ name: "Ben Stokes", price: 119 }, { name: "Rohit Sharma", price: 2 }] }))[0].problem).toBe("over ₹120 Cr");
  });

  it("gives AI tools an example that the app itself accepts", () => {
    const example = AI_INSTRUCTIONS.slice(AI_INSTRUCTIONS.indexOf("{"), AI_INSTRUCTIONS.indexOf("Rules:"));
    expect(read(example)).toMatchObject({ problems: [], teams: [{ code: "CSK", players: [{}, {}, {}] }] });
  });
});

it("says who RTM can still take back, within 6 in all, 5 capped and 2 uncapped", () => {
  const kept = (c: number, u: number) => [...Array.from({ length: c }, () => ({ is_capped: true })), ...Array.from({ length: u }, () => ({ is_capped: false }))];
  expect(rtmLeft(4, kept(0, 2))).toBe("4 RTM cards, for at most 4 capped and 0 uncapped players");
  expect(rtmLeft(4, kept(1, 1))).toBe("4 RTM cards, for at most 4 capped and 1 uncapped player");
  expect(rtmLeft(3, kept(3, 0))).toBe("3 RTM cards, for at most 2 capped and 2 uncapped players");
  expect(rtmLeft(1, kept(5, 0))).toBe("1 RTM card, for at most 0 capped and 1 uncapped player");
  expect(rtmLeft(0, kept(5, 1))).toBe("no RTM cards");
});

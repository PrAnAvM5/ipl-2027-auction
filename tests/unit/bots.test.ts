import { describe, expect, it } from "vitest";
import { STYLES as CHARS, charOf, dice } from "../../scripts/bots/characters.ts";
import { type BotRun, type BotSetup, problem, report, statusText, STYLES } from "../../src/lib/bots.ts";

const setup: BotSetup & { seed: number } = { games: 1, me: "CSK", teams: [{ code: "CSK", style: "random" }, { code: "GT", style: "stars" }], spend: 50, chance: 50, mischief: 25, speed: "fast", until: "season", season: 2026, seed: 5 };
const run: BotRun = { id: 3, created_at: "2026-12-28T06:00:00Z", status: "done", setup, until: "season", note: null, stop: false, facts: { calls: 10, typical_ms: 200, slowest_ms: 900 }, bugs: 1, checks: 1, last: null, games: [] };

describe("bot matches", () => {
  it("knows every character on the page", () => {
    expect(STYLES.map(([k]) => k).filter((k) => k !== "random").sort()).toEqual(Object.keys(CHARS).sort());
  });
  it("makes the same choices again with the same seed", () => {
    const roll = (s: string) => { const d = dice(s); return Array.from({ length: 5 }, d); };
    expect(roll("5:1")).toEqual(roll("5:1"));
    expect(roll("5:1")).not.toEqual(roll("5:2"));
    expect(roll("5:1").every((x) => x >= 0 && x < 1)).toBe(true);
    expect(charOf("stars", { spend: 100, chance: 0 }, dice("1")).greed).toBeGreaterThan(charOf("stars", { spend: 0, chance: 0 }, dice("1")).greed);
  });
  it("needs two teams and a bot", () => {
    expect(problem(setup)).toBeNull();
    expect(problem({ ...setup, teams: setup.teams.slice(0, 1) })).toMatch(/two teams/);
  });
  it("writes a report with the bugs first and enough to repeat it", () => {
    const text = report(run, [{ id: 1, at: "2026-12-28T06:01:02Z", game: "Bots 3", level: "ok", body: "All fine." }, { id: 2, at: "2026-12-28T06:01:03Z", game: "Bots 3", level: "bug", body: "KKR has too much." }], "abc1234");
    expect(text).toContain("seed 5");
    expect(text).toContain("a person plays CSK");
    expect(text.indexOf("06:01:03 [Bots 3] KKR has too much.")).toBeLessThan(text.indexOf("PASSED"));
    expect(text).toContain("version abc1234");
  });
  it("says what a run is doing", () => {
    expect(statusText({ status: "running", stop: true, note: null })).toMatch(/Stopping/);
    expect(statusText({ status: "failed", stop: false, note: "GitHub said no." })).toBe("GitHub said no.");
  });
});

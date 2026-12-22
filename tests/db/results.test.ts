import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });

const load = (rows: object[], as: Team = "CSK") => g.as(as, `select admin_load_results($1)`, [JSON.stringify(rows)]);
const loadErr = (rows: object[], as: Team = "CSK") => g.err(as, `select admin_load_results($1)`, [JSON.stringify(rows)]);
const row = async (name: string, team: Team, price_lakh: number, via = "") => ({ player_id: await g.playerId(name), team, price_lakh, via });

describe("loading the main auction result", () => {
  it("gives players to teams, takes the money, clears the practice auction and starts the season", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.as("DC", `select place_bid($1, 200)`, [lot]);
    await g.as("CSK", `select host_hammer()`);
    expect(await load([await row("Suryakumar Yadav", "CSK", 1450, "marquee"), await row("Ben Stokes", "RR", 900), await row("Rohit Sharma", "RR", 30)])).toBe(3);
    expect(await g.purse("CSK")).toBe(12000 - 1450);
    expect(await g.purse("RR")).toBe(12000 - 930);
    expect(await g.purse("DC")).toBe(12000);
    const s = await g.as("RR", `select room_state()`);
    expect(s).toMatchObject({ phase: "season", lot: null, next: [] });
    const [sky] = await g.q(`select acquired_via from ownerships where price_lakh = 1450`);
    expect(sky.acquired_via).toBe("marquee");
    expect((await g.as("CSK", `select health_check()`)).purse_mismatches).toBe(0);
  });

  it("can be loaded again to fix a mistake", async () => {
    await load([await row("Ben Stokes", "RR", 900)]);
    await load([await row("Ben Stokes", "GT", 950)]);
    expect(await g.purse("RR")).toBe(12000);
    expect(await g.purse("GT")).toBe(12000 - 950);
    expect(await g.q(`select 1 from ownerships`)).toHaveLength(1);
  });

  it("refuses bad data and changes nothing", async () => {
    await load([await row("Ben Stokes", "RR", 900)]);
    const stokes = await row("Ben Stokes", "GT", 100);
    expect(await loadErr([])).toBe("no_rows");
    expect(await loadErr([stokes, { ...stokes, team: "RR" }])).toBe("player_twice");
    expect(await loadErr([{ ...stokes, team: "XYZ" }])).toBe("invalid_row");
    expect(await loadErr([{ ...stokes, player_id: 99999 }])).toBe("invalid_row");
    expect(await loadErr([{ ...stokes, price_lakh: -5 }])).toBe("invalid_row");
    expect(await loadErr([{ ...stokes, price_lakh: 12001 }])).toBe("over_purse");
    const overseas = await g.q(`select id from players where is_overseas limit 9`);
    expect(await loadErr(overseas.map((p) => ({ player_id: p.id, team: "GT", price_lakh: 30 })))).toBe("squad_limits");
    expect(await g.purse("RR")).toBe(12000 - 900);
    expect(await g.purse("GT")).toBe(12000);
  });

  it("refuses once players have been traded, and refuses non-admins", async () => {
    await load([await row("Ben Stokes", "RR", 900)]);
    expect(await loadErr([await row("Ben Stokes", "RR", 900)], "RR")).toBe("admin_only");
    await g.q(`update ownerships set valid_to = now()`);
    expect(await loadErr([await row("Ben Stokes", "GT", 900)])).toBe("season_started");
  });
});

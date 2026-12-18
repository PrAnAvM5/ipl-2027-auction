import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { Game } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
});
afterEach(async () => {
  await g.close();
});

async function healthAsAnon() {
  const c = await g.su.connect();
  try {
    await c.query("begin; set local role anon");
    const { rows } = await c.query("select health_check() h");
    await c.query("commit");
    return rows[0].h;
  } finally {
    c.release();
  }
}

describe("health_check", () => {
  it("is callable with the public anon key and reports a clean system", async () => {
    const h = await healthAsAnon();
    expect(h).toMatchObject({
      participants: 10,
      lots_on_block: 0,
      overdue_lots: 0,
      squads_over_max: 0,
      overseas_over_max: 0,
      purse_mismatches: 0,
    });
  });

  it("stays clean through a full sale and an undo", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.as("DC", `select place_bid($1, 300)`, [lot]);
    await g.as("CSK", `select host_hammer()`);
    expect((await healthAsAnon()).purse_mismatches).toBe(0);
    await g.as("CSK", `select admin_undo_last()`);
    expect((await healthAsAnon()).purse_mismatches).toBe(0);
  });

  it("detects a purse edited outside the rules", async () => {
    await g.q(`update participants set purse_lakh = purse_lakh + 1 where franchise_code = 'RR'`);
    expect((await healthAsAnon()).purse_mismatches).toBe(1);
  });

  it("detects a lot nobody advanced after its timer", async () => {
    const lot = await g.startLotFor("Ben Stokes");
    await g.q(`update lots set deadline = clock_timestamp() - interval '2 minutes' where id = $1`, [lot]);
    expect((await healthAsAnon()).overdue_lots).toBe(1);
  });

  it("does not let anon read game tables", async () => {
    const c = await g.su.connect();
    try {
      await c.query("begin; set local role anon");
      await expect(c.query("select * from participants")).rejects.toThrow(/permission denied/);
    } finally {
      await c.query("rollback");
      c.release();
    }
  });
});


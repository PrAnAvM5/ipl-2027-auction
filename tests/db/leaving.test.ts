import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeEach(async () => {
  g = await Game.create();
  await g.q(`update participants set is_admin = true where franchise_code = 'SRH' and game_id = 1`);
});
afterEach(async () => { await g.close(); });
const row = async (code: string, game = 1) => (await g.q(`select * from participants where franchise_code = $1 and game_id = $2`, [code, game]))[0];
const GONE = { user_id: null, email: null, is_admin: false, display_name: "Nobody yet", leave_asked_at: null };

describe("leaving a game", () => {
  it("waits for an admin, keeps the squad, and frees the team", async () => {
    const kkr = await row("KKR");
    await g.as("CSK", `select admin_assign_player($1, $2, 300)`, [await g.playerId("Ben Stokes"), kkr.id]);
    await g.as("KKR", `select ask_to_leave(true)`);
    expect((await row("KKR")).user_id).toBe(kkr.user_id); // nothing happened yet
    expect((await g.as("KKR", `select game_header(1)`)).leaving).toBe(true);
    expect((await g.as("CSK", `select home()`)).games[0].leaving).toBe(1);
    expect((await g.as("RR", `select home()`)).games[0].leaving).toBe(0);
    expect(await g.err("RR", `select admin_decide_leave($1, true)`, [kkr.id])).toBe("admin_only");
    await g.as("SRH", `select admin_decide_leave($1, true)`, [kkr.id]);
    expect(await row("KKR")).toMatchObject({ ...GONE, purse_lakh: kkr.purse_lakh - 300 });
    expect(await g.q(`select count(*)::int n from ownerships where participant_id = $1 and valid_to is null`, [kkr.id])).toEqual([{ n: 1 }]);
    expect(await g.as("KKR", `select game_header(1)`)).toBeNull();
    expect(await g.err("SRH", `select admin_decide_leave($1, true)`, [kkr.id])).toBe("already_changed");
  });

  it("can be taken back or refused", async () => {
    const kkr = await row("KKR");
    await g.as("KKR", `select ask_to_leave(true)`);
    await g.as("KKR", `select ask_to_leave(false)`);
    expect(await g.err("CSK", `select admin_decide_leave($1, true)`, [kkr.id])).toBe("already_changed");
    await g.as("KKR", `select ask_to_leave(true)`);
    await g.as("CSK", `select admin_decide_leave($1, false)`, [kkr.id]);
    expect(await row("KKR")).toMatchObject({ user_id: kkr.user_id, leave_asked_at: null });
  });

  it("of an admin is decided by the owner only", async () => {
    const srh = await row("SRH");
    await g.as("SRH", `select ask_to_leave(true)`);
    expect(await g.err("SRH", `select admin_decide_leave($1, true)`, [srh.id])).toBe("owner_only");
    await g.as("CSK", `select admin_decide_leave($1, true)`, [srh.id]);
    expect(await row("SRH")).toMatchObject(GONE);
  });
});

describe("deleting an account", () => {
  it("removes the person everywhere, and signing in again starts fresh", async () => {
    const uid = g.users.get("KKR");
    await g.q(`update participants set email = 'kkr@test' where user_id = $1 and game_id = 1`, [uid]);
    expect(await g.err("KKR", `select delete_my_account('nope')`)).toBe("wrong_word");
    await g.as("KKR", `select delete_my_account('delete')`);
    expect(await g.q(`select 1 from auth.users where id = $1`, [uid])).toEqual([]);
    expect(await g.q(`select 1 from participants where user_id = $1 or email = 'kkr@test'`, [uid])).toEqual([]);
    expect(await g.q(`select 1 from join_requests where user_id = $1`, [uid])).toEqual([]);
    expect(await row("KKR")).toMatchObject(GONE);
    await g.q(`insert into auth.users (email) values ('kkr@test')`);
    expect((await row("KKR")).user_id).toBeNull();
  });

  it("isn't for the owner, and waits while the person leads a bid", async () => {
    expect(await g.err("CSK", `select delete_my_account('DELETE')`)).toBe("owner_stays");
    await g.as("CSK", `select admin_build_sets(25, null, 'main')`);
    await g.as("CSK", `select admin_open_room('main')`);
    const lot = await g.as("CSK", `select host_start_lot()`);
    await g.as("KKR", `select place_bid($1, $2)`, [lot.id, lot.base_lakh]);
    expect(await g.err("KKR", `select delete_my_account('DELETE')`)).toBe("lot_in_progress");
    expect(await g.err("CSK", `select admin_free_team($1)`, [(await row("KKR")).id])).toBe("lot_in_progress");
    await g.as("RR", `select delete_my_account('DELETE')`);
    expect(await row("RR")).toMatchObject(GONE);
  });
});

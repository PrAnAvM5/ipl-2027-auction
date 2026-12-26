import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Game, type Team } from "./harness";

let g: Game;
beforeEach(async () => { g = await Game.create(); });
afterEach(async () => { await g.close(); });
const send = (a: Team, b: Team, body: string) => g.as<string>(a, `select team_send($1, $2)`, [g.pid(b), body]).then(Number);
const read = async (a: Team, b: Team) => (await g.as(a, `select team_chat($1)`, [g.pid(b)])).map((m: any) => m.body);
const chats = async (a: Team) => (await g.as(a, `select team_chats()`)).map((c: any) => [c.with_id, c.unread]);

describe("a chat between two teams", () => {
  it("is seen by those two and nobody else, admins included", async () => {
    await send("RR", "GT", " Want Patidar? ");
    await send("GT", "RR", "Maybe");
    expect(await read("RR", "GT")).toEqual(["Want Patidar?", "Maybe"]);
    expect(await read("GT", "RR")).toEqual(["Want Patidar?", "Maybe"]);
    for (const t of ["CSK", "KKR"] as Team[]) {
      expect(await read(t, "RR")).toEqual([]);
      expect(await read(t, "GT")).toEqual([]);
      expect(await chats(t)).toEqual([]);
      expect(Number((await g.as(t, `select room_state()`)).chats)).toBe(0);
      for (const x of ["team_messages", "team_reads", "replacements"]) expect(await g.err(t, `select * from ${x}`)).toContain("permission denied");
    }
    expect(JSON.stringify(await g.as("CSK", `select chat_feed('main')`))).not.toContain("Patidar");
  });

  it("only rings the two phones, without the words", async () => {
    const may = (t: Team, topic: string) => g.as(t, `select _may_listen($1)`, [topic]);
    expect(await may("RR", `team:${g.pid("RR")}`)).toBe(true);
    expect(await may("GT", `team:${g.pid("RR")}`)).toBe(false);
    expect(await may("CSK", `team:${g.pid("RR")}`)).toBe(false); // the platform owner neither
    expect(await may("GT", "auction:1")).toBe(true);
  });

  it("counts what is unread, on every phone of that person", async () => {
    await send("RR", "GT", "one");
    const id = await send("RR", "GT", "two");
    await send("KKR", "GT", "hi");
    expect(await chats("GT")).toEqual([[g.pid("KKR"), 1], [g.pid("RR"), 2]]);
    expect(await chats("RR")).toEqual([[g.pid("GT"), 0]]);
    await g.as("GT", `select team_read($1, $2)`, [g.pid("RR"), id]);
    await g.as("GT", `select team_read($1, 0)`, [g.pid("RR")]); // an older phone can't mark it unread again
    expect(await chats("GT")).toEqual([[g.pid("KKR"), 1], [g.pid("RR"), 0]]);
  });

  it("forgets messages after 30 days", async () => {
    await send("RR", "GT", "old");
    await g.q(`update team_messages set created_at = now() - interval '31 days'`);
    await send("RR", "GT", "new");
    expect(await read("GT", "RR")).toEqual(["new"]);
    expect(await g.q(`select 1 from team_messages`)).toHaveLength(2); // hidden already, deleted by:
    await chats("KKR"); // anyone opening the game
    expect(await g.q(`select body from team_messages`)).toEqual([{ body: "new" }]);
    await g.q(`update team_messages set created_at = now() - interval '31 days'`);
    await g.q(`select health_check()`); // or the hourly check
    expect(await g.q(`select body from team_messages`)).toEqual([]);
  });

  it("is gone when one of them leaves, so the next owner can't read it", async () => {
    await send("RR", "GT", "secret");
    await send("KKR", "RR", "other");
    await g.as("CSK", `select admin_free_team($1)`, [g.pid("GT")]);
    expect((await g.q(`select body from team_messages`)).map((m) => m.body)).toEqual(["other"]);
    expect(await g.err("RR", `select team_send($1, 'x')`, [g.pid("GT")])).toBe("nobody_there");
  });

  it("refuses empty, endless and too many messages, and talking to yourself or another game", async () => {
    expect(await g.err("RR", `select team_send($1, '  ')`, [g.pid("GT")])).toBeTruthy();
    expect(await g.err("RR", `select team_send($1, repeat('x', 501))`, [g.pid("GT")])).toBeTruthy();
    expect(await g.err("RR", `select team_send($1, 'x')`, [g.pid("RR")])).toBe("own_team");
    const [other] = await g.q(`insert into participants (game_id, franchise_code, display_name, user_id) values (2, 'GT', 'x', $1) returning id`, [g.users.get("KKR")]);
    expect(await g.err("RR", `select team_send($1, 'x')`, [other.id])).toBe("nobody_there");
    for (let i = 0; i < 30; i++) await send("RR", "GT", "spam");
    expect(await g.err("RR", `select team_send($1, 'x')`, [g.pid("GT")])).toBe("too_fast");
  });
});

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Game } from "./harness";

let g: Game;
beforeAll(async () => { g = await Game.create(); });
afterAll(() => g.close());

type Opened = { game: { id: number; participant_id: string }; room: Record<string, unknown>; first: Record<string, unknown> };
const open = (team: "CSK" | "RR") => g.as<Opened>(team, `select open_game(1)`);

describe("opening a game in one trip", () => {
  it("brings exactly what the separate questions would", async () => {
    await g.as("RR", `select send_chat('hello')`);
    const o = await open("RR");
    expect(o.game).toEqual(await g.as("RR", `select game_header(1)`));
    const room = await g.as<Record<string, unknown>>("RR", `select room_state()`);
    expect({ ...o.room, server_now: 0 }).toEqual({ ...room, server_now: 0 });
    for (const [part, call] of [["trades_view", "trades_view()"], ["replacements_view", "replacements_view()"], ["team_chats", "team_chats()"], ["chat_main", "chat_feed('main')"], ["chat_auction", "chat_feed('auction')"]])
      expect(o.first[part], part).toEqual(await g.as("RR", `select ${call}`));
    expect(o.first).not.toHaveProperty("leaderboard");
  });
  it("brings the leaderboard and this team's own points once the season is on", async () => {
    await g.q(`insert into ownerships (game_id, player_id, participant_id, price_lakh, acquired_via) select 1, id, $1, 30, 'auction' from players limit 1`, [g.pid("RR")]);
    await g.q(`update auction_state set finished = true, open_room = null where game_id = 1`);
    const o = await open("RR");
    expect(o.room.phase).toBe("season");
    expect(o.first.team_points).toHaveLength(1);
    expect(o.first.leaderboard).toEqual(await g.as("RR", `select leaderboard()`));
    expect(o.first.team_points).toEqual(await g.as("RR", `select team_points($1)`, [g.pid("RR")]));
    expect(o.first.forecast_view).toEqual(await g.as("RR", `select forecast_view()`));
  });
  it("gives nothing for a game you are not in", async () => {
    expect(await g.as("RR", `select open_game(999)`)).toBeNull();
  });
});

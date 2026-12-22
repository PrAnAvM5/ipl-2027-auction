import { describe, expect, it } from "vitest";
import { addMessage, type FeedItem, lastId, unread } from "../../src/lib/room/chat.ts";
import { acquired, filterPlayers, type ListedPlayer } from "../../src/lib/room/players.ts";

const msg = (id: number, who = "a"): FeedItem => ({ key: `m${id}`, id, participant_id: who, body: `b${id}` });
const sale: FeedItem = { key: "s1", player: "X", sold_to: "a", sold_lakh: 200 };

describe("chat feed", () => {
  it("adds a live message once, even if it arrives twice", () => {
    const once = addMessage([msg(1), sale], { id: 2, participant_id: "b", body: "hi" });
    expect(once).toHaveLength(3);
    expect(addMessage(once, { id: 2, participant_id: "b", body: "hi" })).toBe(once);
  });
  it("counts unread messages from others only, ignoring sales", () => {
    const feed = [msg(1, "b"), sale, msg(2, "me"), msg(3, "b"), msg(4, "c")];
    expect(lastId(feed)).toBe(4);
    expect(unread(feed, 1, "me")).toBe(2);
    expect(unread(feed, 4, "me")).toBe(0);
  });
});

describe("player filters", () => {
  const p = (name: string, over: Partial<ListedPlayer> = {}): ListedPlayer => ({
    id: 1, name, role: "Batter", ipl_team: "KKR", is_overseas: false, is_capped: true, base_lakh: 200, status: "upcoming", set: null,
    owner_id: null, price_lakh: null, via: null, ...over,
  });
  const all = [p("Rinku Singh"), p("Arshdeep Singh", { role: "Bowler", status: "sold" }), p("José Müller", { status: "unsold" }), p("Phil Salt", { status: "live" })];
  const names = (f: Partial<Parameters<typeof filterPlayers>[1]>) => filterPlayers(all, { text: "", role: "", status: "all", ...f }).map((x) => x.name);
  it("finds words in any order, ignoring case and accents", () => {
    expect(names({ text: "singh RIN" })).toEqual(["Rinku Singh"]);
    expect(names({ text: "jose mull" })).toEqual(["José Müller"]);
    expect(names({ text: "zzz" })).toEqual([]);
  });
  it("filters by status and role together", () => {
    expect(names({ status: "left" })).toEqual(["Rinku Singh", "Phil Salt"]);
    expect(names({ status: "sold", role: "Batter" })).toEqual([]);
    expect(names({ status: "sold", role: "Bowler" })).toEqual(["Arshdeep Singh"]);
  });
  it("names how a player joined, except a normal auction buy", () => {
    expect([acquired("retained"), acquired("auction"), acquired(null)]).toEqual(["Retained", "", ""]);
  });
});

import { expect, it } from "vitest";
import { currentSet, hasStarted, leftIn, setSummary } from "../../src/lib/room/sets.ts";
import type { AuctionSet, LotStatus } from "../../src/lib/room/types.ts";

const set = (room: "main" | "marquee", ...st: LotStatus[]) => ({ id: 1, room, name: "x", players: st.map((status) => ({ status })) }) as AuctionSet;

it("opens on the set that is being played", () => {
  const sets = [set("marquee", "queued"), set("main", "sold", "unsold"), set("main", "sold", "queued"), set("main", "queued")];
  expect(currentSet(sets, "main")).toBe(2);
  expect(currentSet(sets, null)).toBe(0);
  expect(currentSet([...sets, set("main", "live")], "main")).toBe(4);
  expect(currentSet([set("main", "sold"), set("main", "unsold")], "main")).toBe(1);
  expect(currentSet([], "main")).toBe(0);
});
it("sums up a set", () => {
  expect(setSummary(set("main", "queued", "live", "sold", "unsold"))).toBe("2 to come, 1 sold, 1 unsold");
  expect(setSummary(set("main", "queued"))).toBe("1 to come");
});
it("knows how far each half of the auction is", () => {
  const sets = [set("marquee", "sold", "live", "queued"), set("main", "queued", "queued"), set("main", "queued")];
  expect([leftIn(sets, "marquee"), leftIn(sets, "main")]).toEqual([1, 3]);
  expect([hasStarted(sets, "marquee"), hasStarted(sets, "main")]).toEqual([true, false]);
});

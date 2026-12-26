import type { AuctionSet, SetPlayer } from "./types.ts";

const waiting = (p: SetPlayer) => p.status === "queued";
const up = (p: SetPlayer) => !["queued", "sold", "unsold"].includes(p.status);

/** The set to show first: the one with the player who is up, else the first with players to come, else the last. */
export function currentSet(sets: AuctionSet[], room: string | null): number {
  const here = (s: AuctionSet) => !room || s.room === room;
  let i = sets.findIndex((s) => s.players.some(up));
  if (i < 0) i = sets.findIndex((s) => here(s) && s.players.some(waiting));
  return i < 0 ? Math.max(0, sets.length - 1) : i;
}

/** "12 to come, 5 sold, 1 unsold" */
export function setSummary(s: AuctionSet): string {
  const n = (f: (p: SetPlayer) => boolean) => s.players.filter(f).length;
  const parts: [number, string][] = [[n((p) => waiting(p) || up(p)), "to come"], [n((p) => p.status === "sold"), "sold"], [n((p) => p.status === "unsold"), "unsold"]];
  return parts.filter(([c]) => c > 0).map(([c, t]) => `${c} ${t}`).join(", ");
}

/** Players still to come in the marquee set and in the main sets. */
export function leftIn(sets: AuctionSet[], room: "marquee" | "main"): number {
  return sets.filter((s) => s.room === room).reduce((n, s) => n + s.players.filter(waiting).length, 0);
}
export const hasStarted = (sets: AuctionSet[], room: "marquee" | "main") => sets.some((s) => s.room === room && s.players.some((p) => !waiting(p)));

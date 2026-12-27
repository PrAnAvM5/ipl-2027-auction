import type { Bid, Lot, RoomState, Squad } from "./types.ts";

export const OPEN_STATUSES = ["live", "paused", "rtm_offer", "rtm_raise", "rtm_decide"];

/** What the server says about a lot: the row itself, its last bids, and what Undo would take back. */
export type LotMessage = Lot & { server_now?: number; bids?: Bid[]; undo?: RoomState["undo"]; up?: { player: RoomState["player"]; set: RoomState["set"] } | null };

/**
 * Applies a live 'lot' message straight away. Other messages about another lot, or older than what is on screen, are
 * ignored; the room is read again for those.
 */
export function applyLot(state: RoomState, { bids, undo, up, ...lot }: LotMessage): RoomState {
  // Somebody new is up, and the message says who.
  if (up && state.lot && lot.id !== state.lot.id && !OPEN_STATUSES.includes(state.lot.status))
    return { ...state, lot, player: up.player, set: up.set, bids: [], undo: undo === undefined ? state.undo : undo, next: state.next.filter((n) => n.lot_id !== lot.id) };
  if (!state.lot || lot.id !== state.lot.id || lot.version <= state.lot.version) return state;
  return { ...state, lot: { ...state.lot, ...lot }, bids: bids ?? state.bids, undo: undo === undefined ? state.undo : undo };
}

/** A bid changes nothing but what its message holds. Everything else, like a sale, needs the whole room again. */
export const isPlainBid = (shown: Lot | null, msg: LotMessage): boolean =>
  !!msg.bids && shown?.id === msg.id && shown.status === "live" && msg.status === "live";

/** True if a room_state() answer was read before a live message we have already shown. */
export function isBehind(answer: RoomState, shown: RoomState): boolean {
  return !!answer.lot && answer.lot.id === shown.lot?.id && answer.lot.version < shown.lot.version;
}

export function applySquad(state: RoomState, msg: Squad): RoomState {
  return { ...state, squads: state.squads.map((s) => (s.participant_id === msg.participant_id ? { ...s, ...msg } : s)) };
}

/** Milliseconds left on the lot's timer: frozen while paused, null when no timer is running. */
export function remainingMs(lot: Lot | null, serverNow: number | null): number | null {
  if (!lot) return null;
  if (lot.status === "paused") return lot.paused_remaining_ms;
  if (!lot.deadline || serverNow === null) return null;
  return new Date(lot.deadline).getTime() - serverNow;
}

/** Whole seconds to show. Rounds up, so "1" means there is still time and "0" means time is up. */
export function secondsLeft(ms: number | null): number | null {
  return ms === null ? null : Math.max(0, Math.ceil(ms / 1000));
}

/** Ink or white, whichever reads better on a franchise colour. */
export function textOn(hex: string): "#14163a" | "#fff" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.0607 ? "#fff" : "#14163a"; // 0.0607 is the ink
}

/** When this phone asks the server to close a lot whose time is up. One team at a time, so one question is usually enough. */
export function closingDelay(state: RoomState, myId: string | null, random: number): number {
  const place = state.squads.findIndex((s) => s.participant_id === myId);
  return 50 + (place < 0 ? 1500 : place * 150) + random * 100;
}

import type { Lot, RoomState, Squad } from "./types.ts";

export const OPEN_STATUSES = ["live", "paused", "rtm_offer", "rtm_raise", "rtm_decide"];

/**
 * Applies a live 'lot' message straight away, so a new price shows without waiting for the
 * follow-up room_state() call. Messages about another lot, or older than what is on screen,
 * are ignored; the follow-up call brings those up to date.
 */
export function applyLot(state: RoomState, msg: Lot & { server_now?: number }): RoomState {
  if (!state.lot || msg.id !== state.lot.id || msg.version <= state.lot.version) return state;
  const isNewBid =
    msg.status === "live" && msg.leader_id !== null && msg.current_lakh !== null &&
    msg.current_lakh > (state.lot.current_lakh ?? 0);
  const bids = isNewBid
    ? [{ id: (state.bids[0]?.id ?? 0) + 1, participant_id: msg.leader_id!, amount_lakh: msg.current_lakh! }, ...state.bids].slice(0, 4)
    : state.bids;
  return { ...state, lot: { ...state.lot, ...msg }, bids };
}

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

/** Black or white, whichever reads better on a franchise colour. */
export function textOn(hex: string): "#000" | "#fff" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (lum + 0.05) >= (lum + 0.05) / 0.05 ? "#fff" : "#000";
}

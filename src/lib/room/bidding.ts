import { formatCr, minNextBid } from "../money.ts";
import type { RoomState } from "./types.ts";

/** The usual raise on the big button: +0.5 Cr. */
export const QUICK_RAISE_LAKH = 50;
/** A typed bid this far above the lowest legal one is probably a slip (65 instead of 6.5), so ask first. */
export const BIG_JUMP_LAKH = 500;

export type BidOptions =
  | { can: true; min: number; quick: number; max: number }
  | { can: false; reason: string };

/**
 * What this team may do right now. Only decides what to show: the database checks every bid again.
 * Returns null when there is nothing to say (no lot running, or it is over).
 */
export function bidOptions(state: RoomState, myId: string): BidOptions | null {
  const { lot, player, limits } = state;
  const me = state.squads.find((s) => s.participant_id === myId);
  if (!lot || !player || !me) return null;
  if (lot.status !== "live" && lot.status !== "paused") return null;
  if (me.squad_count >= limits.max_squad) return { can: false, reason: `Your squad is full (${me.squad_count}/${limits.max_squad}).` };
  if (player.is_overseas && me.overseas_count >= limits.max_overseas)
    return { can: false, reason: `Overseas full (${me.overseas_count}/${limits.max_overseas}). You can still bid on Indian players.` };
  if (lot.leader_id === myId) return { can: false, reason: `You have the highest bid at ${formatCr(lot.current_lakh!)}.` };
  const min = minNextBid(lot.current_lakh, lot.base_lakh);
  if (min > me.purse_lakh)
    return { can: false, reason: `Not enough purse: the next bid is ${formatCr(min)} and you have ${formatCr(me.purse_lakh)}.` };
  if (lot.status === "paused") return { can: false, reason: "Paused by the host." };
  const usual = lot.current_lakh === null ? lot.base_lakh : lot.current_lakh + QUICK_RAISE_LAKH;
  return { can: true, min, quick: usual <= me.purse_lakh ? usual : min, max: me.purse_lakh };
}

/** Why a typed amount can't be bid, or null if it can. */
export function checkAmount(lakh: number | null, o: { min: number; max: number }): string | null {
  if (lakh === null) return "Type an amount in crore, like 6.5.";
  if (lakh < o.min) return `The lowest bid now is ${formatCr(o.min)}.`;
  if (lakh > o.max) return `You only have ${formatCr(o.max)}.`;
  return null;
}

const ERRORS: Record<string, string> = {
  bid_too_low: "Someone bid first. Check the new price.",
  already_leading: "You already have the highest bid.",
  time_up: "Too late, time ran out.",
  lot_not_open: "Bidding isn't open right now.",
  squad_full: "Your squad is full.",
  overseas_full: "You already have the maximum overseas players.",
  insufficient_purse: "You don't have enough purse for that.",
  lot_in_progress: "A player is already up.",
  no_queued_lots: "No players are left in the sets.",
  no_lot_on_block: "No player is up right now.",
  not_live: "That player isn't open for bidding.",
  already_paused: "Already paused.",
  not_paused: "Already running.",
  already_changed: "The other admin just did something. Check and try again.",
  nothing_to_undo: "There is nothing to undo.",
  admin_only: "Only admins can do that.",
};

/** Turns a database error into something a player understands. */
export function explain(message: string | undefined): string {
  return ERRORS[message ?? ""] ?? "That didn't go through. Check the price and try again.";
}

const UNDO: Record<string, string> = { bid: "bid", start: "start" };

/** "Undo bid", "Undo sale"…, so the host knows what they are taking back. */
export function undoLabel(kind: string): string {
  if (UNDO[kind]) return `Undo ${UNDO[kind]}`;
  if (kind.endsWith("_unsold")) return "Undo unsold";
  if (kind.endsWith("_sold")) return "Undo sale";
  return "Undo last";
}


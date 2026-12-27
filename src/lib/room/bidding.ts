import { formatCr, minNextBid } from "../money.ts";
import { inRtm } from "./rtm.ts";
import type { RoomState } from "./types.ts";

/** A typed bid this far above the lowest legal one is probably a slip (65 instead of 6.5), so ask first. */
export const BIG_JUMP_LAKH = 500;

export type BidOptions =
  | { can: true; min: number; max: number }
  | { can: false; reason: string };

/**
 * What this team may do right now. Only decides what to show: the database checks every bid again.
 * Returns null when there is nothing to say (no lot running, or it is over).
 */
export function bidOptions(state: RoomState, myId: string | null): BidOptions | null {
  const { lot, player, limits } = state;
  const me = state.squads.find((s) => s.participant_id === myId);
  if (!lot || !player || !me) return null;
  if (lot.status !== "live" && lot.status !== "paused") return null;
  if (inRtm(lot)) return { can: false, reason: "Paused during RTM. Bidding on this player is over." };
  if (state.out.includes(me.participant_id)) return { can: false, reason: "Your team is out of the game." };
  if (me.squad_count >= limits.max_squad) return { can: false, reason: `Your squad is full (${me.squad_count}/${limits.max_squad}).` };
  if (player.is_overseas && me.overseas_count >= limits.max_overseas)
    return { can: false, reason: `Overseas full (${me.overseas_count}/${limits.max_overseas}). You can still bid on Indian players.` };
  if (lot.leader_id === myId) return { can: false, reason: `You have the highest bid at ${formatCr(lot.current_lakh!)}.` };
  const min = minNextBid(lot.current_lakh, lot.base_lakh, state.steps);
  if (min > me.purse_lakh)
    return { can: false, reason: `Not enough purse: the next bid is ${formatCr(min)} and you have ${formatCr(me.purse_lakh)}.` };
  if (lot.status === "paused") return { can: false, reason: "Paused by the host." };
  return { can: true, min, max: me.purse_lakh };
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
  team_out: "Your team is out of the game.",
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
  room_closed: "The auction isn’t open right now.",
  season_started: "Players have been traded since, so this can’t be taken back.",
  other_room: "That player is in the other room.",
  no_team: "You don't have a team in this game.",
  not_rtm_holder: "That's for the other team to decide.",
  not_buyer: "That's for the other team to decide.",
  no_rtm: "There is no RTM to cancel now.",
  no_rtm_offer: "That moment has passed.",
  not_raise_stage: "That moment has passed.",
  not_decide_stage: "That moment has passed.",
};

/** Turns a database error into something a player understands. */
export function explain(message: string | undefined): string {
  return ERRORS[message ?? ""] ?? "That didn't go through. Check the price and try again.";
}

/** The ways a right to match ends, each with a sale. */
const ENDS_RTM = ["rtm_declined", "rtm_lapsed", "rtm_passed", "rtm_matched", "rtm_unaffordable", "rtm_cancelled", "match_lapsed"];
const UNDO: Record<string, string> = { bid: "bid", start: "start" };

/** "Undo bid", "Undo sale"…, so the host knows what they are taking back. */
export function undoLabel(kind: string): string {
  if (UNDO[kind]) return `Undo ${UNDO[kind]}`;
  if (kind === "rtm_offered") return "Back to bidding";
  if (kind.endsWith("_unsold")) return "Undo unsold";
  if (kind.endsWith("_sold") || ENDS_RTM.includes(kind)) return "Undo sale";
  return "Undo last";
}


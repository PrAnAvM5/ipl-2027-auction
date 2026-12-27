import type { Lot } from "./types.ts";

/** Each RTM step gets this long. */
export const RTM_SECONDS = 20;
export const isRtm = (lot: Lot | null) => !!lot && lot.status.startsWith("rtm_");

/** A right to match is going on, also while the auction is paused. */
export const inRtm = (lot: Lot | null) => isRtm(lot) || (lot?.status === "paused" && !!lot.paused_from?.startsWith("rtm_"));

export type RtmStep =
  | { act: "offer" | "raise" | "decide" }
  | { act: "wait"; text: string };

/** What this team can do now. `code` names a team by its id. */
export function rtmStep(lot: Lot, myId: string | null, code: (id: string | null) => string): RtmStep {
  const holder = code(lot.rtm_holder_id);
  const buyer = code(lot.leader_id);
  switch (lot.status) {
    case "rtm_offer":
      return lot.rtm_holder_id === myId ? { act: "offer" } : { act: "wait", text: `Bidding is over. ${holder} can use RTM to take him from ${buyer === "You" ? "you" : buyer}.` };
    case "rtm_raise":
      return lot.leader_id === myId ? { act: "raise" } : { act: "wait", text: `${holder === "You" ? "You are" : `${holder} is`} using RTM. ${buyer} may raise the price once.` };
    default:
      return lot.rtm_holder_id === myId ? { act: "decide" } : { act: "wait", text: `${holder} decides: match the price, or let ${buyer === "You" ? "you" : buyer} have him.` };
  }
}

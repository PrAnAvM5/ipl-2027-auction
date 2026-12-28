import type { BidStep } from "../money.ts";

export type AuctionRoom = "marquee" | "main";
export type ChatRoom = "main" | "auction";

export type LotStatus =
  | "queued" | "live" | "paused" | "rtm_offer" | "rtm_raise" | "rtm_decide" | "sold" | "unsold";

/** A row of public.lots, as sent by room_state() and by the 'lot' live message. */
export interface Lot {
  id: number;
  player_id: number;
  ordinal: number;
  base_lakh: number;
  status: LotStatus;
  current_lakh: number | null;
  leader_id: string | null;
  rtm_holder_id: string | null;
  timer_seconds: number;
  deadline: string | null;
  paused_remaining_ms: number | null;
  /** What was going on when it was paused. */
  paused_from?: string | null;
  sold_to: string | null;
  sold_lakh: number | null;
  version: number;
}

export interface Player {
  id: number;
  name: string;
  role: string;
  nationality: string;
  ipl_team: string;
  is_overseas: boolean;
  is_capped: boolean;
}

export interface Squad {
  participant_id: string;
  display_name: string;
  franchise_code: string;
  purse_lakh: number;
  rtm_cards: number;
  squad_count: number;
  overseas_count: number;
}

export interface Bid {
  id: number;
  participant_id: string;
  amount_lakh: number;
}

export interface NextLot {
  lot_id: number;
  name: string;
  role: string;
  is_overseas: boolean;
  base_lakh: number;
}

export interface RoomState {
  server_now: number;
  /** Changes with everything else here. A phone compares it to see whether it missed something. */
  pulse?: string;
  phase: string;
  /** The auction room that is open, if any. */
  open_room: AuctionRoom | null;
  rooms: Partial<Record<AuctionRoom, { total: number; left: number }>>;
  limits: { min_squad: number; max_squad: number; max_overseas: number };
  lot: Lot | null;
  player: Player | null;
  set: { name: string; room: AuctionRoom; ordinal: number; count: number; size: number } | null;
  bids: Bid[];
  next: NextLot[];
  squads: Squad[];
  /** Newest message in each chat, so a phone can tell when it missed one. */
  last_chat: Record<ChatRoom, number>;
  /** Goes up when a trade this person may see changes. */
  trades: number;
  /** Newest message in this team's private chats. */
  chats: number;
  /** Changes when an injury replacement this person may see changes. */
  replacements: number;
  /** Changes when the auction sets change. */
  sets: number;
  /** Teams that are disqualified. */
  out: string[];
  /** When the first IPL match starts, once the fixtures are in. */
  first_match: string | null;
  /** That moment has come and squads under the minimum haven't been checked yet. */
  check_due: boolean;
  /** Teams with a person behind them. */
  taken: string[];
  steps: BidStep[];
  default_timer: number;
  /** The step Undo would take back, or null when there is nothing to undo. */
  undo: { event_id: number; kind: string } | null;
}

export interface SetPlayer {
  id: number;
  name: string;
  role: string;
  is_overseas: boolean;
  is_capped: boolean;
  base_lakh: number;
  status: LotStatus;
  sold_to: string | null;
  sold_lakh: number | null;
}
export interface AuctionSet {
  id: number;
  room: AuctionRoom;
  name: string;
  players: SetPlayer[];
}
export interface SetsView {
  /** Whether an admin can still make new sets for the main auction. */
  can_plan: boolean;
  /** Somebody has been up, so retentions and the marquee list are settled. */
  begun: boolean;
  /** Players the main auction would have now. */
  pool: number;
  /** Players the teams kept. They are never in a set. */
  retained: number;
  sets: AuctionSet[];
}

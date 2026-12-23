import type { Colour } from "@/lib/game";
import type { AuctionRoom } from "@/lib/room/types";

export interface AdminTeam {
  participant_id: string;
  code: string;
  display_name: string;
  taken: boolean;
  is_admin: boolean;
  rtm_cards: number;
  players: number;
  retained: number;
}
export interface AdminGame {
  id: number;
  name: string;
  colour: Colour;
  invite_code: string | null;
  is_owner: boolean;
  phase: string;
  open_room: AuctionRoom | null;
  marquee: number;
  rooms: Partial<Record<AuctionRoom, { total: number; left: number; started: boolean }>>;
  teams: AdminTeam[];
  requests: { id: number; email: string; display_name: string; code: string }[];
}

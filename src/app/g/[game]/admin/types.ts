import type { Colour } from "@/lib/game";

export interface AdminTeam {
  participant_id: string;
  code: string;
  display_name: string;
  taken: boolean;
  is_admin: boolean;
  leaving: boolean;
  out: boolean;
  rtm_cards: number;
  players: number;
  retained: number;
}
export interface AdminGame {
  id: number;
  name: string;
  colour: Colour;
  phase: string;
  invite_code: string | null;
  is_owner: boolean;
  marquee: number[];
  /** The squads from before the last load or clear, if there are any. */
  backup: { reason: "load" | "clear"; at: string } | null;
  teams: AdminTeam[];
  requests: { id: number; email: string; display_name: string; code: string }[];
}

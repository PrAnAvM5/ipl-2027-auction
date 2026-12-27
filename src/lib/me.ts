import "server-only";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { supabasePublicConfig } from "@/lib/env";
import type { GameHeader } from "@/lib/game";
import type { RoomState } from "@/lib/room/types";
import { question } from "@/lib/season/kept";
import { supabaseServer } from "@/lib/supabase/server";

/**
 * Who is signed in. Null when signed out. The session is a signed note: its signature is checked here, without asking the
 * sign-in service each time. The database checks it again with every question. Asked once per page, however many parts need it.
 */
export const getUser = cache(async (): Promise<{ id: string; email: string | null } | null> => {
  if (!supabasePublicConfig()) return null; // no database configured (e.g. a bare local build)
  const { data } = await (await supabaseServer()).auth.getClaims();
  return data ? { id: data.claims.sub, email: typeof data.claims.email === "string" ? data.claims.email : null } : null;
});

const gameId = async (params: Promise<{ game: string }>) => {
  const { game } = await params;
  if (!/^\d{1,9}$/.test(game)) notFound();
  return Number(game);
};

const header = cache(async (id: number): Promise<GameHeader | null> => {
  const { data, error } = await (await supabaseServer()).rpc("game_header", { p_game: id });
  if (error) throw new Error(`game_header failed: ${error.message}`);
  return data as GameHeader | null;
});

/** The game in the address, if the visitor may see it. Otherwise they go home, or to sign-in. */
export async function requireGame(params: Promise<{ game: string }>, need: "member" | "admin" = "member"): Promise<GameHeader> {
  if (!(await getUser())) redirect("/login");
  const game = await header(await gameId(params));
  if (!game) redirect("/");
  if (need === "admin" && !game.is_admin) redirect(`/g/${game.id}`);
  return game;
}

/** What a game's page starts with, by the question it answers (see `question`). The chats go by their own names. */
export type First = Record<string, unknown>;

/** Everything a game's page needs to open, in one trip to the database. */
export async function openGame(params: Promise<{ game: string }>): Promise<{ game: GameHeader; room: RoomState; first: First }> {
  if (!(await getUser())) redirect("/login");
  const id = await gameId(params);
  const { data, error } = await (await supabaseServer(id)).rpc("open_game", { p_game: id });
  if (error) throw new Error(`open_game failed: ${error.message}`);
  if (!data) redirect("/");
  const opened = data as { game: GameHeader; room: RoomState; first: First };
  const { team_points: mine, ...first } = opened.first;
  if (mine) first[question("team_points", { p_participant: opened.game.participant_id })] = mine; // only this team's own
  return { ...opened, first };
}

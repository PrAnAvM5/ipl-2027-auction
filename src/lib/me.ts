import "server-only";
import { notFound, redirect } from "next/navigation";
import { supabasePublicConfig } from "@/lib/env";
import type { GameHeader } from "@/lib/game";
import { supabaseServer } from "@/lib/supabase/server";

/** Who is signed in. Null when signed out. */
export async function getUser(): Promise<{ id: string; email: string | null } | null> {
  if (!supabasePublicConfig()) return null; // no database configured (e.g. a bare local build)
  const { data } = await (await supabaseServer()).auth.getUser();
  return data.user ? { id: data.user.id, email: data.user.email ?? null } : null;
}

/** The game in the address, if the visitor may see it. Otherwise they go home, or to sign-in. */
export async function requireGame(params: Promise<{ game: string }>, need: "member" | "admin" = "member"): Promise<GameHeader> {
  if (!(await getUser())) redirect("/login");
  const { game } = await params;
  if (!/^\d{1,9}$/.test(game)) notFound();
  const { data, error } = await (await supabaseServer()).rpc("game_header", { p_game: Number(game) });
  if (error) throw new Error(`game_header failed: ${error.message}`);
  if (!data) redirect("/");
  const header = data as GameHeader;
  if (need === "admin" && !header.is_admin) redirect(`/g/${header.id}`);
  return header;
}

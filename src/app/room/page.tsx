import { redirect } from "next/navigation";
import { getMe } from "@/lib/me";
import type { RoomState } from "@/lib/room/types";
import { supabaseServer } from "@/lib/supabase/server";
import { Room } from "./Room";

export const dynamic = "force-dynamic";

export default async function RoomPage() {
  const me = await getMe();
  if (!me) redirect("/login");
  if (!me.participant) redirect("/");

  const { data, error } = await (await supabaseServer()).rpc("room_state");
  if (error || !data) throw new Error(`room_state failed: ${error?.message ?? "no data"}`);
  return <Room initial={data as RoomState} me={{ participantId: me.participant.id, isAdmin: me.participant.isAdmin }} />;
}

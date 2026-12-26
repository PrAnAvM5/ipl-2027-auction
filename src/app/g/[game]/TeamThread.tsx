"use client";
import { useEffect } from "react";
import { type ChatMessage, lastId } from "@/lib/room/chat";
import { explainTrade } from "@/lib/season/trades";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Thread } from "./Chat";
import type { TeamOf } from "./Table";

/** The private chat with one other team. Opening it marks it read on all of your phones. */
export function TeamThread({ partner, myId, team, news, onRead }: { partner: string; myId: string; team: TeamOf; news: string; onRead: () => void }) {
  const { data, reload } = useRpc<ChatMessage[]>("team_chat", { p_with: partner }, news);
  const feed = data ?? [];
  const newest = lastId(feed.filter((m) => m.participant_id === partner));
  useEffect(() => {
    if (newest) void supabaseBrowser().rpc("team_read", { p_with: partner, p_id: newest }).then(onRead);
  }, [newest, partner, onRead]);
  const send = async (body: string): Promise<string | null> => {
    const { error } = await supabaseBrowser().rpc("team_send", { p_to: partner, p_body: body }).abortSignal(AbortSignal.timeout(8000));
    if (error) return ["nobody_there", "too_fast"].includes(error.message) ? explainTrade(error.message) : "Not sent. Check your connection and try again.";
    reload();
    return null;
  };
  return <Thread feed={feed} myId={myId} canSend team={team} onSend={send} />;
}

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { addMessage, type ChatMessage, type FeedItem, lastId, unread } from "./chat";
import type { RoomState } from "./types";
import type { ChatListener } from "./useRoom";

const KEY = "ipl2027.chat-read";
function savedRead() {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

/** The chat feed: loaded once, extended live, and read again whenever this phone may have missed something. */
export function useChat(state: RoomState, myId: string, open: boolean, listen: (fn: ChatListener) => void) {
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [readUpTo, setReadUpTo] = useState(0);
  const known = useRef(0);

  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("chat_feed").abortSignal(AbortSignal.timeout(8000));
    if (!data) return;
    const items = data as FeedItem[];
    known.current = Math.max(known.current, lastId(items));
    // Keep a message that arrived live while this answer was on its way.
    setFeed((now) => now.filter((x): x is ChatMessage => "body" in x && x.id > lastId(items)).reduce<FeedItem[]>(addMessage, items));
  }, []);

  const receive = useCallback((m: Omit<ChatMessage, "key">) => {
    known.current = Math.max(known.current, m.id);
    setFeed((now) => addMessage(now, m));
  }, []);

  useEffect(() => listen(receive), [listen, receive]);

  // A sale or an undo changes the notes in the feed.
  const { lot } = state;
  const outcome = lot && (lot.status === "sold" || lot.status === "unsold") ? `${lot.id}:${lot.version}` : `${lot?.id}:open`;
  useEffect(() => {
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [outcome, load]);

  // room_state() says a newer message exists than we have: we missed it, so read the feed again.
  useEffect(() => {
    if (state.last_chat_id <= known.current) return;
    const t = setTimeout(() => state.last_chat_id > known.current && void load(), 400);
    return () => clearTimeout(t);
  }, [state.last_chat_id, load]);

  const newest = lastId(feed);
  useEffect(() => {
    const t = setTimeout(() => setReadUpTo((r) => Math.max(r, savedRead())), 0);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (!open || !newest) return;
    const t = setTimeout(() => {
      setReadUpTo((r) => Math.max(r, newest));
      try {
        localStorage.setItem(KEY, String(newest));
      } catch {
        // Private browsing: unread counts just start again next time.
      }
    }, 0);
    return () => clearTimeout(t);
  }, [open, newest]);

  /** Returns null when sent, or what went wrong. */
  const send = useCallback(
    async (body: string): Promise<string | null> => {
      const { data, error } = await supabaseBrowser().rpc("send_chat", { p_body: body }).abortSignal(AbortSignal.timeout(8000));
      if (error) return "Not sent. Check your connection and try again.";
      receive({ id: Number(data), participant_id: myId, body });
      return null;
    },
    [myId, receive],
  );

  return { feed, send, unread: open ? 0 : unread(feed, readUpTo, myId) };
}

"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { addMessage, type ChatMessage, type FeedItem, lastId, unread } from "./chat";
import type { ChatRoom, RoomState } from "./types";
import type { ChatListener } from "./useRoom";

function savedRead(key: string) {
  try {
    return Number(localStorage.getItem(key)) || 0;
  } catch {
    return 0;
  }
}

/** One of a game's two chats: loaded once, extended live, and read again whenever this phone may have missed something. */
export function useChat(room: ChatRoom, gameId: number, state: RoomState, myId: string | null, open: boolean, listen: (fn: ChatListener) => () => void, first?: FeedItem[]) {
  const key = `ipl2027.read.${gameId}.${room}`;
  const last = state.last_chat[room];
  const [feed, setFeed] = useState<FeedItem[]>(first ?? []);
  const [readUpTo, setReadUpTo] = useState(0);
  const known = useRef(lastId(first ?? []));
  const came = useRef(!!first); // with the page, so the first reading can be skipped

  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("chat_feed", { p_room: room }).abortSignal(AbortSignal.timeout(8000));
    if (!data) return;
    const items = data as FeedItem[];
    known.current = Math.max(known.current, lastId(items));
    // Keep a message that arrived live while this answer was on its way.
    setFeed((now) => now.filter((x): x is ChatMessage => "body" in x && x.id > lastId(items)).reduce<FeedItem[]>(addMessage, items));
  }, [room]);

  const receive = useCallback((m: Omit<ChatMessage, "key"> & { room?: ChatRoom }) => {
    if (m.room && m.room !== room) return;
    known.current = Math.max(known.current, m.id);
    setFeed((now) => addMessage(now, m));
  }, [room]);

  useEffect(() => listen(receive), [listen, receive]);

  // A sale or an undo changes the notes in the feed.
  const { lot } = state;
  const outcome = lot && (lot.status === "sold" || lot.status === "unsold") ? `${lot.id}:${lot.version}` : `${lot?.id}:open`;
  useEffect(() => {
    if (came.current) return void (came.current = false);
    const t = setTimeout(load, 0);
    return () => clearTimeout(t);
  }, [outcome, load]);

  // room_state() says a newer message exists than we have: we missed it, so read the feed again.
  useEffect(() => {
    if (last <= known.current) return;
    const t = setTimeout(() => last > known.current && void load(), 400);
    return () => clearTimeout(t);
  }, [last, load]);

  const newest = lastId(feed);
  useEffect(() => {
    const t = setTimeout(() => setReadUpTo((r) => Math.max(r, savedRead(key))), 0);
    return () => clearTimeout(t);
  }, [key]);
  useEffect(() => {
    if (!open || !newest) return;
    const t = setTimeout(() => {
      setReadUpTo((r) => Math.max(r, newest));
      try {
        localStorage.setItem(key, String(newest));
      } catch {
        // Private browsing: unread counts just start again next time.
      }
    }, 0);
    return () => clearTimeout(t);
  }, [open, newest, key]);

  /** Returns null when sent, or what went wrong. */
  const send = useCallback(
    async (body: string): Promise<string | null> => {
      const { data, error } = await supabaseBrowser().rpc("send_chat", { p_body: body, p_room: room }).abortSignal(AbortSignal.timeout(8000));
      if (error) return error.message === "too_fast" ? "That’s a lot of messages. Wait a minute." : "Not sent. Check your connection and try again.";
      receive({ id: Number(data), participant_id: myId, body, created_at: new Date().toISOString() });
      return null;
    },
    [myId, receive, room],
  );

  return { feed, send, unread: open ? 0 : unread(feed, readUpTo, myId) };
}

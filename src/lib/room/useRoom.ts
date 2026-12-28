"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { ChatMessage } from "./chat";
import { ServerClock } from "./clock";
import { applyLot, applySquad, closingDelay, isBehind, isPlainBid, type LotMessage, remainingMs, secondsLeft } from "./state";
import type { Lot, RoomState, Squad } from "./types";

export type ChatListener = (m: Omit<ChatMessage, "key">) => void;
export type Connection = "connecting" | "live" | "reconnecting";

/** While live updates are down the room asks for changes itself; while they work this is only a safety net. */
const POLL_AUCTION_MS = 15_000;
const PULSE_MS = 10_000;
const POLL_DOWN_MS = 2_000;
/** A sale tells every phone to read the room again. Spread out, so the database doesn't get all questions in one instant. */
const SPREAD_MS = 300;

export function useRoom(initial: RoomState, gameId: number, myId: string | null) {
  const [state, setState] = useState(initial);
  const [connection, setConnection] = useState<Connection>("connecting");
  /** Counts signals that one of this team's private chats has something new. */
  const [ring, setRing] = useState(0);
  const [seconds, setSeconds] = useState<number | null>(null);

  const clock = useRef(new ServerClock());
  const latest = useRef(initial);
  const requests = useRef({ sent: 0, shown: 0 });
  const chat = useRef(new Set<ChatListener>());

  const update = useCallback((next: RoomState) => {
    latest.current = next;
    setState(next);
  }, []);

  /** Reads the whole room again. Answers that arrive out of order are dropped. */
  const refresh = useCallback(async () => {
    const id = ++requests.current.sent;
    const sentAt = Date.now();
    const { data, error } = await supabaseBrowser().rpc("room_state").abortSignal(AbortSignal.timeout(8000));
    if (error || !data) return false;
    clock.current.sample(data.server_now, sentAt, Date.now());
    if (id > requests.current.shown) {
      requests.current.shown = id;
      if (!isBehind(data as RoomState, latest.current)) update(data as RoomState);
    }
    return true;
  }, [update]);

  /** Shows the result of this phone's own action at once, without waiting for the live message. */
  const applyResult = useCallback((lot: Lot) => update(applyLot(latest.current, lot)), [update]);

  /** Both chats share the one live connection; each registers here to receive messages. */
  const listenToChat = useCallback((fn: ChatListener) => {
    chat.current.add(fn);
    return () => void chat.current.delete(fn);
  }, []);

  // Live updates.
  useEffect(() => {
    const supabase = supabaseBrowser();
    let stopped = false, was = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const refreshSoon = () => {
      clearTimeout(soon);
      soon = setTimeout(refresh, 80 + Math.random() * SPREAD_MS);
    };

    const channel = supabase
      .channel(`auction:${gameId}`, { config: { private: true } })
      .on("broadcast", { event: "lot" }, ({ payload }: { payload: LotMessage }) => {
        const whole = isPlainBid(latest.current.lot, payload);
        update(applyLot(latest.current, payload));
        if (!whole) refreshSoon();
      })
      .on("broadcast", { event: "room" }, refreshSoon)
      .on("broadcast", { event: "chat" }, ({ payload }: { payload: ChatMessage }) => chat.current.forEach((fn) => fn(payload)))
      .on("broadcast", { event: "squad" }, ({ payload }: { payload: Squad }) => update(applySquad(latest.current, payload)));

    // Private chats only ring here. The words are read separately, by the two teams alone.
    const own = myId
      ? supabase.channel(`team:${myId}`, { config: { private: true } }).on("broadcast", { event: "chat" }, () => setRing((n) => n + 1))
      : null;

    void supabase.realtime.setAuth().then(() => {
      if (stopped) return;
      own?.subscribe();
      channel.subscribe((status: string) => {
        if (stopped) return;
        setConnection(status === "SUBSCRIBED" ? "live" : "reconnecting");
        // Catch up on anything missed while disconnected. Outside an auction the page is seconds old the first time, so that can wait a little.
        if (was || latest.current.open_room) refreshSoon();
        else soon ??= setTimeout(refresh, 1000 + Math.random() * 3000);
        was = true;
      });
    });

    const wake = () => document.visibilityState === "visible" && refreshSoon();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      stopped = true;
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      void supabase.removeChannel(channel);
      if (own) void supabase.removeChannel(own);
    };
  }, [refresh, update, gameId, myId]);

  // The first IPL match has started: squads that are too small go out. The server decides, once.
  useEffect(() => {
    if (state.check_due) void supabaseBrowser().rpc("season_check").then(refresh);
  }, [state.check_due, refresh]);

  // Safety net, faster while live updates are down.
  const auction = !!state.open_room;
  useEffect(() => {
    // A phone in a pocket asks nothing; it catches up when it comes back. Outside an auction it only takes the pulse,
    // and reads the room when that has changed.
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      if (connection === "live" && !auction) {
        const { data, error } = await supabaseBrowser().rpc("room_pulse");
        if (error || data === latest.current.pulse) return;
      }
      void refresh();
    };
    const t = setInterval(ask, connection !== "live" ? POLL_DOWN_MS : auction ? POLL_AUCTION_MS : PULSE_MS);
    return () => clearInterval(t);
  }, [connection, auction, refresh]);

  // Countdown. When it reaches zero, every phone asks the server to close the lot; the server acts
  // once, and only if time is really up. The random delay spreads the requests out.
  useEffect(() => {
    let askedAt = 0;
    const random = Math.random();
    const t = setInterval(() => {
      const lot = latest.current.lot;
      const ms = remainingMs(lot, clock.current.now(Date.now()));
      setSeconds(secondsLeft(ms));
      if (lot && lot.status !== "paused" && ms !== null && ms < -closingDelay(latest.current, myId, random) && Date.now() - askedAt > 1500) {
        askedAt = Date.now();
        void supabaseBrowser().rpc("tick", { p_lot_id: lot.id }).then(refresh);
      }
    }, 200);
    return () => clearInterval(t);
  }, [refresh, myId]);

  return { state, connection, seconds, ring, refresh, applyResult, listenToChat };
}

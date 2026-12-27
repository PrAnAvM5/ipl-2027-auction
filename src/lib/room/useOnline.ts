"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

const NOBODY: ReadonlySet<string> = new Set();

/** The teams that have this game open on a screen right now, this one included. A phone in someone's pocket doesn't count. */
export function useOnline(gameId: number, myId: string | null): ReadonlySet<string> {
  const [online, setOnline] = useState(NOBODY);
  useEffect(() => {
    const supabase = supabaseBrowser();
    let stopped = false, joined = false;
    const channel = supabase.channel(`online:${gameId}`, { config: { private: true, presence: { key: myId ?? "admin" } } });
    const show = () => {
      if (!joined || !myId) return;
      void (document.visibilityState === "visible" ? channel.track({}) : channel.untrack());
    };
    channel.on("presence", { event: "sync" }, () => setOnline(new Set(Object.keys(channel.presenceState()))));
    void supabase.realtime.setAuth().then(() => {
      if (stopped) return;
      channel.subscribe((status: string) => {
        if (stopped) return;
        joined = status === "SUBSCRIBED";
        if (joined) show();
        else setOnline(NOBODY); // better no dots than old ones
      });
    });
    document.addEventListener("visibilitychange", show);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", show);
      void supabase.removeChannel(channel);
    };
  }, [gameId, myId]);
  return online;
}

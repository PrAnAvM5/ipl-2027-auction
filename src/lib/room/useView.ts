"use client";
import { useCallback, useSyncExternalStore } from "react";

export type View = "leaderboard" | "matches" | "auction" | "squad" | "more" | "players" | "rulebook" | "trades";
const VIEWS = new Set<string>(["leaderboard", "matches", "auction", "squad", "more", "players", "rulebook", "trades"]);

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

/** The open page of a game lives in the address (#squad), so the phone's back button goes back a page. */
export function useView(first: View): View {
  const hash = useSyncExternalStore(subscribe, useCallback(() => window.location.hash.slice(1), []), () => "");
  return VIEWS.has(hash) ? (hash as View) : first;
}

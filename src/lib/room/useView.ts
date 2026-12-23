"use client";
import { useCallback, useSyncExternalStore } from "react";

export type View = "auction" | "table" | "matches" | "teams" | "players";
const VIEWS: Record<string, View> = { "#table": "table", "#matches": "matches", "#teams": "teams", "#players": "players" };

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

/** The open tab lives in the address (#teams), so the phone's back button goes back a tab. */
export function useView(first: View): View {
  const hash = useSyncExternalStore(subscribe, useCallback(() => window.location.hash, []), () => "");
  return VIEWS[hash] ?? first;
}

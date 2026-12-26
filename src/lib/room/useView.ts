"use client";
import { useCallback, useSyncExternalStore } from "react";
import { parseView, type View } from "./view";

function subscribe(cb: () => void) {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
}

/** The open page of a game lives in the address (#squad, #trades/GT), so the phone's back button goes back a page. */
export function useView(first: View): { view: View; part: string } {
  const hash = useSyncExternalStore(subscribe, useCallback(() => window.location.hash.slice(1), []), () => "");
  return parseView(hash, first);
}

"use client";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { gameIdFrom } from "@/lib/game";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { type Answer, type Kept, needed, newKept, outdate, question } from "./kept";
import { useCame } from "./first";

/** Answers are kept for as long as the page is open, so going back to a tab shows it at once while a new answer is on its way. */
const store = new Map<string, Kept>();
const LOADING: Answer = { data: null, state: "loading" };
const keptFor = (id: string) => {
  let k = store.get(id);
  if (!k) store.set(id, (k = newKept(LOADING)));
  return k;
};
function show(k: Kept, answer: Answer) {
  k.answer = answer;
  k.listeners.forEach((l) => l());
}
function load(id: string, fn: string, params: string, key: string) {
  const k = keptFor(id), turn = ++k.turn;
  k.asking = key;
  k.again = () => load(id, fn, params, key);
  void supabaseBrowser().rpc(fn, JSON.parse(params)).then(({ data, error }: { data: unknown; error: unknown }) => {
    if (turn !== k.turn) return; // a newer question is on its way
    k.asking = null;
    if (error) return show(k, { data: k.answer.data, state: "failed" });
    k.key = key;
    k.at = Date.now();
    show(k, { data, state: "ready" });
  });
}

/** Much changed at once: everything on screen is read again now, the rest when it is next shown. */
export function outdateAll() {
  store.forEach((k) => {
    outdate(k);
    if (k.listeners.size) k.again?.();
  });
}

/**
 * Reads one database function and reads it again when `key` changes. Keeps showing the old answer meanwhile. Parts of the
 * page that ask the same thing share one question. `fresh`: for how long an earlier answer is good enough, in ms.
 */
export function useRpc<T>(fn: string, args: Record<string, unknown>, key: unknown = null, fresh = 1000) {
  const params = JSON.stringify(args), wanted = JSON.stringify(key);
  const id = `${typeof window === "undefined" ? "" : gameIdFrom(window.location.pathname)}|${fn}|${params}`;
  const came = useCame(), first = came.first[question(fn, args)] as T | undefined, { at } = came;
  const { data, state } = useSyncExternalStore(
    useCallback((l: () => void) => { const k = keptFor(id); k.listeners.add(l); return () => void k.listeners.delete(l); }, [id]),
    () => keptFor(id).answer,
    () => LOADING,
  );
  useEffect(() => {
    const k = keptFor(id);
    if (first !== undefined && k.answer.data === null && k.turn === 0) { // it came with the page
      k.turn = 1; k.key = wanted; k.at = at;
      show(k, { data: first, state: "ready" });
    }
    if (needed(k, wanted, Date.now(), fresh)) load(id, fn, params, wanted);
  }, [id, fn, params, wanted, fresh, first, at]);
  return {
    data: (data ?? first ?? null) as T | null,
    state: data === null && first !== undefined ? "ready" as const : state,
    /** After an action on this phone. Whatever else is kept may have changed with it, so it is read again when next shown. */
    reload: useCallback(() => {
      store.forEach(outdate);
      load(id, fn, params, wanted);
    }, [id, fn, params, wanted]),
  };
}

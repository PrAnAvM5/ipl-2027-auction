"use client";
import { useCallback, useEffect, useState } from "react";
import type { ListedPlayer } from "@/lib/room/players";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { explainAdmin } from "./errors";
import type { AdminGame } from "./types";

export type Run = (fn: string, args?: Record<string, unknown>, done?: string) => Promise<unknown>;
export interface Note { ok: boolean; text: string }

/** Runs one admin action at a time and says how it went. */
export function useRun(after: () => Promise<unknown> | void) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const run: Run = async (fn, args = {}, done) => {
    if (busy) return undefined;
    setBusy(true);
    setNote(null);
    const { data, error } = await supabaseBrowser().rpc(fn, args);
    if (error) setNote({ ok: false, text: explainAdmin(error.message, error.details) });
    else if (done) setNote({ ok: true, text: done });
    await after();
    setBusy(false);
    return error ? undefined : (data ?? true);
  };
  return { run, busy, note, setNote };
}

/** The game as its admin sees it, kept fresh. */
export function useAdminGame(initial: AdminGame, players: ListedPlayer[]) {
  const [g, setG] = useState(initial);
  const [list, setList] = useState(players);
  const reload = useCallback(async () => {
    const db = supabaseBrowser();
    const [a, p] = await Promise.all([db.rpc("admin_game"), db.rpc("player_list")]);
    if (a.data) setG(a.data as AdminGame);
    if (p.data) setList(p.data as ListedPlayer[]);
  }, []);
  // New requests show up without a refresh.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void reload(), 20_000);
    return () => clearInterval(t);
  }, [reload]);
  return { g, list, ...useRun(reload) };
}

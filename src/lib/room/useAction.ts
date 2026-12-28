"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { explain } from "./bidding";
import type { Lot } from "./types";

/**
 * Runs one game action at a time. A tap while one is still running is ignored, so a double tap
 * can't bid twice. If no answer comes back, the room is read again, because the bid may have
 * counted even though the reply got lost.
 */
export function useAction(applyResult: (lot: Lot) => void, refresh: () => Promise<boolean>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(t);
  }, [error]);

  const run = useCallback(
    async (fn: string, args: Record<string, unknown> = {}) => {
      if (busy) return false;
      setBusy(true);
      setError(null);
      const { data, error, status } = await supabaseBrowser().rpc(fn, args).abortSignal(AbortSignal.timeout(8000));
      if (error) {
        setError(status === 0 ? "No answer from the server. Check the price before trying again." : explain(error.message));
      } else if (data && typeof data === "object" && "version" in data) {
        applyResult(data as Lot);
      }
      // The answer to a bid holds everything a bid changes. After a refusal the room is read in the background: the new
      // price comes by live message, and a locked button could cost someone the player. Without an answer the button
      // stays locked until the room is read, because that bid may have counted.
      if (fn !== "place_bid" || status === 0) await refresh();
      else if (error) void refresh();
      setBusy(false);
      return !error;
    },
    [busy, applyResult, refresh],
  );

  return { run, busy, error, setError };
}

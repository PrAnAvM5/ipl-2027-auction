"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** Reads one database function and reads it again when `key` changes. Keeps showing the old answer meanwhile. */
export function useRpc<T>(fn: string, args: Record<string, unknown>, key: unknown = null) {
  const [data, setData] = useState<T | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [again, setAgain] = useState(0);
  const params = JSON.stringify(args);
  useEffect(() => {
    let current = true;
    void supabaseBrowser().rpc(fn, JSON.parse(params)).then(({ data, error }: { data: unknown; error: unknown }) => {
      if (!current) return;
      setState(error ? "failed" : "ready");
      if (!error) setData(data as T);
    });
    return () => {
      current = false;
    };
  }, [fn, params, key, again]);
  return { data, state, reload: useCallback(() => setAgain((n) => n + 1), []) };
}

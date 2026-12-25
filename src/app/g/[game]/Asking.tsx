"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { AdminGame } from "./admin/types";
import styles from "./game.module.css";

/** Tells an admin, on every page of the game, that someone wants to join or leave. */
export function Asking({ gameId }: { gameId: number }) {
  const [g, setG] = useState<AdminGame | null>(null);
  const load = useCallback(async () => {
    if (document.visibilityState !== "visible") return;
    const { data } = await supabaseBrowser().rpc("admin_game");
    if (data) setG(data as AdminGame);
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 20_000);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", load);
    };
  }, [load]);
  const asks = [
    ...(g?.requests ?? []).map((r) => `${r.display_name} wants to join as ${r.code}`),
    ...(g?.teams ?? []).filter((t) => t.leaving).map((t) => `${t.display_name} (${t.code}) wants to leave`),
  ];
  return (
    <div role="status">
      {asks.length > 0 && (
        <a href={`/g/${gameId}/admin`} className={styles.asking}>
          <span>{asks.length === 1 ? asks[0] : `${asks.length} people want to join or leave`}</span>
          <b>Answer</b>
        </a>
      )}
    </div>
  );
}

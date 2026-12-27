"use client";
import { useCallback, useEffect, useState } from "react";
import type { Forecast } from "@/lib/season/forecast";
import { forecastReminder } from "@/lib/season/trades";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { AdminGame } from "./admin/types";
import styles from "./game.module.css";

/** One line at the top of every page of the game for each thing that waits for an answer. */
export function Asking({ gameId, isAdmin, isOwner, offers, injuries, short, min, firstMatch }: { gameId: number; isAdmin: boolean; isOwner: boolean; offers: string[]; injuries: string[]; short: { code: string; mine: boolean; has: number }[]; min: number; firstMatch: string | null }) {
  const [o, i] = [offers.length, injuries.length];
  const text = o && i ? `${o + i} trades and injuries wait for your answer`
    : o ? (o === 1 ? `${offers[0]} offers you a trade` : `You have ${o} trade offers`)
    : i ? (i === 1 ? `${injuries[0]} has an injured player to replace` : `${i} teams have an injured player to replace`)
    : null;
  const by = firstMatch ? ` by ${new Date(firstMatch).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Kolkata" })}` : " before the first IPL match";
  const own = short.find((s) => s.mine), others = short.filter((s) => !s.mine);
  return (
    <div role="status" className={styles.asks}>
      {own && <Line href="#trades/new" text={`You have ${own.has} players. You need ${min}${by}, or your team is out`} go="Trade" />}
      {others.length > 0 && <Line href="#squad" text={`${others.map((s) => s.code).join(" and ")} ${others.length === 1 ? "has" : "have"} fewer than ${min} players. They need ${min}${by}`} go="Look" />}
      {text && <Line href="#trades" text={text} go="Look" />}
      {isAdmin && <People gameId={gameId} />}
      {isOwner && <OldForecast gameId={gameId} />}
    </div>
  );
}

const Line = ({ href, text, go }: { href: string; text: string; go: string }) => (
  <a href={href} className={styles.asking}><span>{text}</span><b>{go}</b></a>
);

/** Someone wants to join or leave. */
function People({ gameId }: { gameId: number }) {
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
  return asks.length > 0 && <Line href={`/g/${gameId}/admin`} text={asks.length === 1 ? asks[0] : `${asks.length} people want to join or leave`} go="Answer" />;
}

/** Every second Monday while matches are played: is the forecast older than that? */
function OldForecast({ gameId }: { gameId: number }) {
  const key = `ipl2027.forecast.${gameId}`;
  const [due, setDue] = useState<{ monday: number; trades: number } | null>(null);
  useEffect(() => {
    let current = true;
    void supabaseBrowser().rpc("forecast_view").then(({ data }: { data: unknown }) => {
      const f = data as Forecast | null;
      const monday = f?.playing ? forecastReminder(f.loaded_at, Date.now()) : null;
      if (!current || !monday) return;
      try {
        if (Number(localStorage.getItem(key)) >= monday) return;
      } catch {
        // Private browsing: "Later" just doesn't last.
      }
      setDue({ monday, trades: f!.trades_since });
    });
    return () => {
      current = false;
    };
  }, [key]);
  if (!due) return null;
  const later = () => {
    try {
      localStorage.setItem(key, String(due.monday));
    } catch {
      // See above.
    }
    setDue(null);
  };
  return (
    <p className={styles.reminder}>
      <span>Time to update the forecast{due.trades > 0 ? `: ${due.trades} trade${due.trades === 1 ? "" : "s"} since the last one` : ""}.</span>
      <a href={`/g/${gameId}/admin/season`}>Update</a>
      <button type="button" onClick={later}>Later</button>
    </p>
  );
}

"use client";
import { useEffect, useState } from "react";
import type { View } from "@/lib/room/view";
import { type BotGame, busy, explainBots } from "@/lib/bots";

import { outdateAll, useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./bots.module.css";

/** Only in bot games, only for the owner: start when he's ready, stop, and one match after another. */
export function BotBar({ gameId, view, season, changeKey, refresh }: { gameId: number; view: View; season: boolean; changeKey: string; refresh: () => void }) {
  const [tick, setTick] = useState(0);
  const { data: g } = useRpc<BotGame | null>("bots_game", { p_game: gameId }, `${changeKey}:${tick}`, 5_000);
  const on = !!g && busy(g.status);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => document.visibilityState === "visible" && setTick((n) => n + 1), 10_000);
    return () => clearInterval(t);
  }, [on]);
  const [doing, setDoing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  if (!g) return null;
  const run = async (what: string, fn: string, args: object = {}) => {
    setDoing(what); setError(null); setSaid(null);
    const { data, error } = await supabaseBrowser().rpc(fn, { p_game: gameId, ...args });
    setDoing(null);
    if (error) setError(explainBots(error.message));
    outdateAll(); refresh();
    return error ? null : data;
  };
  const process = async (count: number) => {
    let left = count, wrong = 0, done = 0, last = "";
    while (left > 0) {
      const r = (await run(count === 1 ? "one" : count > 5 ? "all" : "five", "bots_process", { p_count: Math.min(5, left) })) as { done: { no: number; home: string; away: string; abandoned: boolean }[]; wrong: number; left: number } | null;
      if (!r) return;
      wrong += r.wrong; done += r.done.length; left = r.left ? left - r.done.length : 0;
      const m = r.done.at(-1); if (m) last = `Match ${m.no}, ${m.home} v ${m.away}`;
      if (!r.done.length) break;
      if (left > 0) setSaid(`${last} is done…`);
    }
    setSaid(`${done === 1 ? last : `${done} matches`} processed. ${wrong ? "Something doesn’t add up, see the report." : "Every point adds up."}`);
  };
  const playing = busy(g.status), n = g.next?.stage ?? "the next match";
  return (
    <section className={styles.bar} aria-label="Bot match">
      <p><b>{playing ? (g.stop ? "Bots stop after this player" : g.person && !g.go && !season && g.matches === 0 && view === "auction" ? "Bots play here" : "Bots are playing") : "Bot match"}</b>
        <a href="/bots" data-bug={g.bugs > 0 || undefined}>{g.bugs ? `${g.bugs} bug${g.bugs === 1 ? "" : "s"}, report` : "Report"}</a></p>
      {playing && g.person && !g.go && !season && view === "auction" && <button type="button" data-main disabled={!!doing} onClick={() => run("go", "bots_go")}>I’m ready, start the auction</button>}
      {!playing && season && g.matches === 0 && (
        <div><button type="button" disabled={!!doing} onClick={() => run("s", "bots_season", { p_season: 2026 })}>Load IPL 2026</button><button type="button" disabled={!!doing} onClick={() => run("s", "bots_season", { p_season: 2025 })}>Load IPL 2025</button></div>
      )}
      {!playing && g.next && (view === "matches" || view === "leaderboard") && (
        <>
          <button type="button" data-main disabled={!!doing} onClick={() => process(1)}>{doing === "one" ? "Processing…" : `Process ${n.replace(/^Match/, "match")}, ${g.next.home} v ${g.next.away}`}</button>
          <div>
            <button type="button" disabled={!!doing} onClick={() => process(5)}>{doing === "five" ? "Processing…" : "Next 5"}</button>
            <button type="button" disabled={!!doing} onClick={() => process(80)}>{doing === "all" ? "Processing…" : `All ${g.matches - g.done} left`}</button>
          </div>
          {view === "matches" && <small>Play your cards first. The dates move along, so the next match always waits for you.</small>}
        </>
      )}
      {!playing && season && view === "trades" && <button type="button" disabled={!!doing} onClick={async () => { const n = await run("t", "bots_trade"); if (n !== null) setSaid("The bots answered your offers and made some of their own."); }}>Let the bots trade</button>}
      {!playing && g.matches > 0 && !g.next && <small>All {g.matches} matches are done.</small>}
      {said && <p role="status">{said}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

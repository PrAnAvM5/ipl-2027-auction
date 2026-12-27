"use client";
import { useState } from "react";
import { Badge, Sticker } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { acquired } from "@/lib/room/players";
import { biggest, type Purchase, spending } from "@/lib/room/recap";
import type { RoomState } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import type { TeamOf } from "./Table";
import room from "./room.module.css";
import styles from "./game.module.css";

/** Shown while no auction room is open: where each room stands, and what everyone bought. */
export function Recap({ state, team, isAdmin }: { state: RoomState; team: TeamOf; isAdmin: boolean }) {
  const { data, state: loading } = useRpc<Purchase[]>("auction_recap", {});
  const [who, setWho] = useState("");
  const [all, setAll] = useState(false);
  const over = state.phase === "season" || state.phase === "trade_window";
  if (!data) return <section className={room.panel}><p className={room.hint}>{loading === "failed" ? "Couldn’t load the auction. Reload the page to try again." : "Loading…"}</p></section>;
  const status = (r: "marquee" | "main") => {
    const x = state.rooms[r];
    if (over) return "Finished";
    if (!x) return "Not started";
    return x.left === x.total ? "Not started" : x.left ? `Closed for now, ${x.left} left` : "Finished";
  };
  const spent = spending(data);
  const most = Math.max(1, ...spent.map((s) => s.total));
  const sales = data.filter((p) => !who || p.participant_id === who);
  return (
    <section className={room.panel} aria-label="Auction">
      {/* Admins have this in the setup above. */}
      {(over || !isAdmin) && (
        <ul className={styles.rooms}>
          <li><b>Marquee set</b><span>{status("marquee")}</span></li>
          <li><b>Main sets</b><span>{status("main")}</span></li>
        </ul>
      )}
      {!data.length && (
        <p className={room.hint}>
          Nothing has been auctioned yet.{isAdmin ? "" : " It opens here when the admin starts it. Tap Sets to see who is coming."}
        </p>
      )}
      {data.length > 0 && (
        <>
          <h2 className={styles.title}>Biggest buys</h2>
          <ol className={room.players}>
            {biggest(data, 6).map((p) => {
              const t = team(p.participant_id);
              return <li key={p.player}><Sticker name={p.player} role={p.role} code={t?.code} overseas={p.is_overseas} lines={[`${p.role === "Wicketkeeper" ? "Keeper" : p.role === "All-rounder" ? "All-round" : p.role} to ${t?.code}`]} foot={`₹${crore(p.price_lakh)} Cr`} tone="ink" /></li>;
            })}
          </ol>
          <h2 className={styles.title}>What each team spent</h2>
          <ul className={styles.spend}>
            {spent.map((s) => {
              const t = team(s.participant_id);
              return (
                <li key={s.participant_id}>
                  <Badge code={t?.code ?? "–"} size={34} />
                  <span aria-hidden="true"><i style={{ width: `${(s.retained / most) * 100}%`, background: t?.colour, opacity: 0.45 }} /><i style={{ width: `${(s.bought / most) * 100}%`, background: t?.colour }} /></span>
                  <em>₹{crore(s.total)}</em>
                </li>
              );
            })}
          </ul>
          <p className={room.hint}>In crore. The faded part is retentions.</p>
          <button type="button" className={styles.showAll} aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Hide the sales" : `See every sale (${data.length})`}</button>
          {all && (
            <>
                        <select className={styles.select} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Team">
                <option value="">All teams</option>
                {state.squads.map((s) => <option key={s.participant_id} value={s.participant_id}>{team(s.participant_id)?.name}</option>)}
              </select>
              <ul className={styles.sales}>
                {sales.map((p) => (
                  <li key={p.player}>
                    <span>{p.player}<small>{[who ? null : team(p.participant_id)?.code, p.role, acquired(p.via)].filter(Boolean).join(", ")}</small></span>
                    <b>₹{crore(p.price_lakh)}</b>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

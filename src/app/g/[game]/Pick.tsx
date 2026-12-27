"use client";
import { useState } from "react";
import { Sticker } from "@/components/Sticker";
import { shortFigures } from "@/lib/room/figures";
import { filterPlayers, type ListedPlayer } from "@/lib/room/players";
import { Sheet } from "./Sheet";
import room from "./room.module.css";
import styles from "./trades.module.css";

const ROLES = [["Batter", "Batters"], ["Wicketkeeper", "Wicketkeepers"], ["All-rounder", "All-rounders"], ["Bowler", "Bowlers"]] as const;

/** Choosing players out of an album: tap a sticker to take it, tap again to put it back. `one` closes after the first tap. */
export function Pick({ title, hint, players, picked, one, onTap, onClose }: { title: string; hint?: string; players: ListedPlayer[]; picked: number[]; one?: boolean; onTap: (p: ListedPlayer) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const shown = filterPlayers(players, { text, role: "", status: "all" });
  return (
    <Sheet title={title} hint={hint} live={null} onClose={onClose}>
      <div className={`${room.sheet} ${styles.pick}`}>
        {players.length > 12 && <input type="search" className={room.search} value={text} onChange={(e) => setText(e.target.value)} placeholder="Search a name" aria-label="Search a name" />}
        {!shown.length && <p className={room.hint}>{players.length ? "No player with that name here." : "Nobody to choose from."}</p>}
        {ROLES.map(([role, plural]) => {
          const group = shown.filter((p) => p.role === role);
          return group.length > 0 && (
            <section key={role}>
              <h3>{plural}</h3>
              <ul className={room.players}>
                {group.map((p) => {
                  const on = picked.includes(p.id);
                  return (
                    <li key={p.id}>
                      <button type="button" aria-pressed={on} aria-label={p.name} onClick={() => { onTap(p); if (one) onClose(); }}>
                        <Sticker name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} tone={on ? "now" : "plain"} lines={[p.ipl_team, shortFigures(p.name, p.role)]} foot={on ? "Chosen" : "Choose"} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {!one && <div className={styles.done}><button type="button" onClick={onClose}>{picked.length ? `Done, ${picked.length} chosen` : "Done"}</button></div>}
    </Sheet>
  );
}

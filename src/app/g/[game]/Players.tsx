"use client";
import { useEffect, useState } from "react";
import { shortFigures } from "@/lib/room/figures";
import { Sticker } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { acquired, filterPlayers, type ListedPlayer, STATUS_FILTERS, type StatusFilter } from "@/lib/room/players";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./room.module.css";

const ROLES = [
  ["Batter", "Bat", "M17 3l4 4-9 9-4-4zM8 12l4 4-5 5-4-4z"],
  ["Wicketkeeper", "Keep", "M6 11V6a1.500 1.500 0 0 1 3 0V4.500a1.500 1.500 0 0 1 3 0V5a1.500 1.500 0 0 1 3 0v1.500a1.500 1.500 0 0 1 3 0V15c0 4-2 6-6 6s-6-2-7-5l-1.500-4c0-1.500 2-1.500 2.500 0z"],
  ["All-rounder", "Both", "M16 3l4 4-8 8-4-4zM8 11l4 4-4 4-4-4zM18.500 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  ["Bowler", "Bowl", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 4.500c2.500 4.500 2.500 10.500 0 15M14.500 4c2 4.500 2 11.500 0 16"],
] as const;

/** Everyone in the league: who is still to come, who went where and for how much. */
export function Players({ changeKey, team }: { changeKey: string; team: (id: string | null) => { code: string; colour: string } | null }) {
  const [players, setPlayers] = useState<ListedPlayer[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  // Read again whenever a lot starts or ends.
  useEffect(() => {
    let current = true;
    void supabaseBrowser().rpc("player_list").then(({ data }: { data: unknown }) => {
      if (!current) return;
      setFailed(!data);
      if (data) setPlayers(data as ListedPlayer[]);
    });
    return () => {
      current = false;
    };
  }, [changeKey]);

  const shown = players ? filterPlayers(players, { text, role, status }) : [];
  return (
    <section className={styles.panel} aria-label="Players">
      <input className={styles.search} type="search" value={text} onChange={(e) => setText(e.target.value)} placeholder="Search players" aria-label="Search players" />
      <div className={styles.filters}>
        <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)} aria-label="Status">
          {Object.entries(STATUS_FILTERS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <div role="group" aria-label="Role">
          {ROLES.map(([r, short, icon]) => (
            <button key={r} type="button" aria-pressed={role === r} aria-label={`${r}s`} onClick={() => setRole(role === r ? "" : r)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
              {short}
            </button>
          ))}
        </div>
      </div>
      <p className={styles.hint} aria-live="polite">
        {players ? `${shown.length} player${shown.length === 1 ? "" : "s"}` : failed ? "Couldn’t load the players. Go back and try again." : "Loading…"}
      </p>
      <ul className={styles.players}>
        {shown.map((p) => (
          <li key={p.id}>
            <Sticker name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} tone={p.status === "live" ? "now" : p.status === "sold" || p.status === "unsold" ? "ink" : "plain"}
              lines={[`${p.role === "Wicketkeeper" ? "Keeper" : p.role}, ${p.ipl_team}`, [!p.is_capped && "Uncapped", p.status === "sold" ? acquired(p.via) : p.status === "marquee" ? "settled offline" : p.status === "upcoming" ? p.set ?? "no set yet" : null].filter(Boolean).join(", "), shortFigures(p.name, p.role)]}
              foot={p.status === "sold" ? `${team(p.owner_id)?.code} ₹${crore(p.price_lakh ?? 0)}` : p.status === "live" ? "On now" : p.status === "unsold" ? "Unsold" : p.status === "marquee" ? "Marquee" : `Base ₹${crore(p.base_lakh)}`} />
          </li>
        ))}
      </ul>
    </section>
  );
}

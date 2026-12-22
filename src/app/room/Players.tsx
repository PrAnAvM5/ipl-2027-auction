"use client";
import { useEffect, useState } from "react";
import { crore } from "@/lib/money";
import { acquired, filterPlayers, type ListedPlayer, STATUS_FILTERS, type StatusFilter } from "@/lib/room/players";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./room.module.css";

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
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role">
          <option value="">All roles</option>
          <option value="Batter">Batters</option>
          <option value="Wicketkeeper">Wicketkeepers</option>
          <option value="All-rounder">All-rounders</option>
          <option value="Bowler">Bowlers</option>
        </select>
      </div>
      <p className={styles.hint} aria-live="polite">
        {players ? `${shown.length} player${shown.length === 1 ? "" : "s"}` : failed ? "Couldn’t load the players. Go back and try again." : "Loading…"}
      </p>
      <ul className={styles.players}>
        {shown.map((p) => (
          <li key={p.id}>
            <span>
              <b>{p.name}</b>
              <small>{[p.role, p.is_overseas ? "overseas" : null, p.is_capped ? null : "uncapped", p.ipl_team].filter(Boolean).join(", ")}</small>
            </span>
            <Outcome p={p} team={team} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Outcome({ p, team }: { p: ListedPlayer; team: (id: string | null) => { code: string; colour: string } | null }) {
  if (p.status === "sold") {
    const t = team(p.owner_id);
    return (
      <span className={styles.outcome}>
        <b><i style={{ background: t?.colour }} aria-hidden="true" />{t?.code} ₹{crore(p.price_lakh ?? 0)}</b>
        <small>{acquired(p.via)}</small>
      </span>
    );
  }
  if (p.status === "live") return <span className={styles.outcome}><b data-live="true">On now</b></span>;
  if (p.status === "unsold") return <span className={styles.outcome}><b>Unsold</b></span>;
  if (p.status === "marquee") return <span className={styles.outcome}><b>Marquee</b><small>settled offline</small></span>;
  return (
    <span className={styles.outcome}>
      <b>Base ₹{crore(p.base_lakh)}</b>
      <small>{p.set ?? "not in a set yet"}</small>
    </span>
  );
}

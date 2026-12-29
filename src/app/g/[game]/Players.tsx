"use client";
import { useState } from "react";
import { longFigures } from "@/lib/room/figures";
import { How, Photo } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { acquired, filterPlayers, type ListedPlayer, STATUS_FILTERS, type StatusFilter } from "@/lib/room/players";
import { textOn } from "@/lib/room/state";
import { useMore } from "@/lib/useMore";
import { useRpc } from "@/lib/season/useRpc";
import styles from "./room.module.css";

const ROLES = [
  ["Batter", "Bat", "M17 3l4 4-9 9-4-4zM8 12l4 4-5 5-4-4z"],
  ["Wicketkeeper", "Keep", "M6 11V6a1.500 1.500 0 0 1 3 0V4.500a1.500 1.500 0 0 1 3 0V5a1.500 1.500 0 0 1 3 0v1.500a1.500 1.500 0 0 1 3 0V15c0 4-2 6-6 6s-6-2-7-5l-1.500-4c0-1.500 2-1.500 2.500 0z"],
  ["All-rounder", "Both", "M16 3l4 4-8 8-4-4zM8 11l4 4-4 4-4-4zM18.500 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z"],
  ["Bowler", "Bowl", "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM9 4.500c2.500 4.500 2.500 10.500 0 15M14.500 4c2 4.500 2 11.500 0 16"],
] as const;

/** Everyone in the league: who is still to come, who went where and for how much. */
export function Players({ changeKey, team }: { changeKey: string; team: (id: string | null) => { code: string; colour: string } | null }) {
  const { data: players, state } = useRpc<ListedPlayer[]>("player_list", {}, changeKey); // read again whenever a lot starts or ends
  const failed = state === "failed";
  const [text, setText] = useState("");
  const [role, setRole] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  const shown = players ? filterPlayers(players, { text, role, status }) : [];
  const { first: some, more } = useMore(shown, `${text}|${role}|${status}`);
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
      <ul className={styles.everyone}>
        {some.map((p) => (
          <Row key={p.id} p={p} team={team(p.owner_id)} />
        ))}
      </ul>
      {more}
    </section>
  );
}

/** One player over the whole width. The photo is his real life, the strip on the right is this game. */
function Row({ p, team }: { p: ListedPlayer; team: { code: string; colour: string } | null }) {
  const way = p.status === "sold" ? acquired(p.via) : "";
  return (
    <li data-now={p.status === "live" || undefined}>
      <div className={styles.shot}><Photo name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} /></div>
      <div className={styles.about1}>
        <b>{p.name}</b>
        <span>{p.role === "Wicketkeeper" ? "Keeper" : p.role}{p.is_capped ? "" : ", uncapped"}</span>
        <span>{longFigures(p.name, p.role) ?? "No T20 figures yet"}</span>
      </div>
      <div className={styles.fate} data-is={p.status} style={team && p.status === "sold" ? { background: team.colour, color: textOn(team.colour) } : undefined}>
        {p.status === "sold" ? <><span>{way === "Retained" ? "Kept by" : way === "Traded" || way === "Replacement" ? "Now at" : "Sold to"} {team?.code}</span> <b>₹{crore(p.price_lakh ?? 0)} Cr</b>{way && <How way={way} />}</>
          : p.status === "live" ? <b>On now</b>
          : p.status === "unsold" ? <b>Unsold</b>
          : p.status === "marquee" ? <><b>Marquee</b> <span>settled offline</span></>
          : <><span>{p.set ?? "No set yet"}</span> <b>₹{crore(p.base_lakh)} Cr</b> <span>base price</span></>}
      </div>
    </li>
  );
}

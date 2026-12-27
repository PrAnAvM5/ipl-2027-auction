"use client";
import { useEffect, useState } from "react";
import { franchise } from "@/lib/franchises";
import { crore } from "@/lib/money";
import type { RoomState, Squad } from "@/lib/room/types";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { acquired } from "@/lib/room/players";
import styles from "./room.module.css";

const ROLES = ["Batter", "Wicketkeeper", "All-rounder", "Bowler"] as const;
const PLURAL: Record<string, string> = { Batter: "Batters", Wicketkeeper: "Wicketkeepers", "All-rounder": "All-rounders", Bowler: "Bowlers" };

/** Every team's purse and squad size, live. Tapping a team opens its players. */
export function Teams({ state, myId, over, trading, onChat }: { state: RoomState; myId: string | null; over: boolean; trading: boolean; onChat: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const { limits } = state;
  const squads = [...state.squads].sort((a, b) => Number(b.participant_id === myId) - Number(a.participant_id === myId) || a.franchise_code.localeCompare(b.franchise_code));
  return (
    <section className={styles.panel} aria-label="Teams">
      {!squads.length && <p className={styles.hint}>No teams yet. They show up here once someone joins or a squad is loaded.</p>}
      <ul className={styles.teams}>
        {squads.map((s) => {
          const f = franchise(s.franchise_code);
          const isOpen = open === s.participant_id;
          return (
            <li key={s.participant_id}>
              <button type="button" className={styles.teamRow} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.participant_id)}>
                <i style={{ background: f?.colour }} aria-hidden="true" />
                <span className={styles.teamName}>
                  <b>{s.franchise_code}{s.participant_id === myId ? " (you)" : ""}</b>
                  {state.out.includes(s.participant_id) ? <small data-out="true">Out of the game</small> : over && s.squad_count < limits.min_squad ? <small data-out="true">{limits.min_squad - s.squad_count} short of {limits.min_squad}</small> : <small>{s.display_name}</small>}
                </span>
                <span className={styles.teamCount}>
                  {s.squad_count}/{limits.max_squad}, {s.overseas_count} OS
                  <span className={styles.meter} aria-hidden="true"><span style={{ width: `${(s.squad_count / limits.max_squad) * 100}%` }} /></span>
                </span>
                <strong>₹{crore(s.purse_lakh)}</strong>
              </button>
              {isOpen && myId && !(state.out.includes(s.participant_id) && s.participant_id === myId) && (s.participant_id === myId ? trading : state.taken.includes(s.participant_id)) && (
                <div className={styles.teamDo}>
                  {s.participant_id === myId
                    ? <a href="#trades/injury">Replace an injured player</a>
                    : <><button type="button" onClick={() => onChat(s.participant_id)}>Chat with {s.franchise_code}</button>{trading && !state.out.includes(myId) && !state.out.includes(s.participant_id) && <a href={`#trades/${s.franchise_code}`}>Offer a trade</a>}</>}
                </div>
              )}
              {isOpen && !state.out.includes(s.participant_id) && <SquadList squad={s} min={limits.min_squad} changeKey={`${state.trades}:${state.replacements}`} />}
            </li>
          );
        })}
      </ul>
      <p className={styles.hint}>
        {over
          ? `Money left, in crore. OS means overseas. Squads are ${limits.min_squad} to ${limits.max_squad} players. A team below ${limits.min_squad} when the first IPL match starts is out, and its players become unsold.`
          : `Purses in crore. OS means overseas. A team needs ${limits.min_squad} players when the first IPL match starts, or it is out.`}
      </p>
    </section>
  );
}

interface Owned {
  player_id: number;
  name: string;
  role: string;
  is_overseas: boolean;
  price_lakh: number;
  acquired_via: string;
}

function SquadList({ squad, min, changeKey }: { squad: Squad; min: number; changeKey: string }) {
  const [players, setPlayers] = useState<Owned[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Read again whenever this team buys or loses someone.
  useEffect(() => {
    let current = true;
    void supabaseBrowser()
      .from("current_squads")
      .select("player_id, name, role, is_overseas, price_lakh, acquired_via")
      .eq("participant_id", squad.participant_id)
      .order("price_lakh", { ascending: false })
      .then(({ data }: { data: unknown }) => {
        if (!current) return;
        setFailed(!data);
        if (data) setPlayers(data as Owned[]);
      });
    return () => {
      current = false;
    };
  }, [squad.participant_id, squad.squad_count, squad.purse_lakh, changeKey]);

  if (!players) return <p className={styles.hint}>{failed ? "Couldn’t load this squad. Close it and try again." : "Loading…"}</p>;
  if (!players.length) return <p className={styles.hint}>No players yet.</p>;
  return (
    <div className={styles.squadList}>
      {ROLES.map((role) => {
        const group = players.filter((p) => p.role === role);
        if (!group.length) return null;
        return (
          <div key={role}>
            <h3>{PLURAL[role]} ({group.length})</h3>
            <ul>
              {group.map((p) => (
                <li key={p.player_id}>
                  <span>
                    {p.name}
                    <small>{[p.is_overseas && "Overseas", acquired(p.acquired_via)].filter(Boolean).join(", ")}</small>
                  </span>
                  <span>₹{crore(p.price_lakh)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {squad.squad_count < min && <p className={styles.hint}>Needs {min - squad.squad_count} more to reach {min}.</p>}
    </div>
  );
}

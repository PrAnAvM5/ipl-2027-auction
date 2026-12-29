"use client";
import { useEffect, useState } from "react";
import { Badge, How, Slots, Sticker } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { FRANCHISES } from "@/lib/franchises";
import type { RoomState, Squad } from "@/lib/room/types";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { acquired } from "@/lib/room/players";
import styles from "./room.module.css";

const ROLES = ["Batter", "Wicketkeeper", "All-rounder", "Bowler"] as const;
const PLURAL: Record<string, string> = { Batter: "Batters", Wicketkeeper: "Wicketkeepers", "All-rounder": "All-rounders", Bowler: "Bowlers" };

/** Every team's purse and squad size, live. Tapping a team opens its players; on the squad page your own are open already. */
export function Teams({ state, myId, over, trading, album, online, onChat }: { online: ReadonlySet<string>; state: RoomState; myId: string | null; over: boolean; trading: boolean; album?: boolean; onChat: (id: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [mineOpen, setMineOpen] = useState(!!album);
  const { limits } = state;
  const squads = [...state.squads].sort((a, b) => Number(b.participant_id === myId) - Number(a.participant_id === myId) || a.franchise_code.localeCompare(b.franchise_code));
  return (
    <section className={album ? styles.album : styles.panel} aria-label="Teams">
      {!squads.length && <p className={styles.hint}>No teams yet. They show up here once someone joins or a squad is loaded.</p>}
      <ul className={styles.teams}>
        {squads.map((s) => {
          const mine = s.participant_id === myId, out = state.out.includes(s.participant_id);
          const isOpen = mine ? mineOpen : open === s.participant_id;
          return (
            <li key={s.participant_id} data-mine={mine || undefined}>
              <button type="button" className={styles.teamRow} aria-expanded={isOpen} onClick={() => (mine ? setMineOpen(!mineOpen) : setOpen(isOpen ? null : s.participant_id))}>
                <Badge code={s.franchise_code} size={mine ? 48 : 42} online={online.has(s.participant_id)} />
                <span className={styles.teamName}>
                  <b>{s.franchise_code}{mine ? " (you)" : ""}</b>
                  {out ? <small data-out="true">Out of the game</small> : <small>{s.display_name}</small>}
                </span>
                <span className={styles.teamCount}>
                  <strong>₹{crore(s.purse_lakh)}</strong>
                  <small><b data-low={(over && !out && s.squad_count < limits.min_squad) || undefined}>{s.squad_count}</b>/{limits.max_squad}, {s.overseas_count} OS</small>
                </span>
                <Slots count={s.squad_count} overseas={s.overseas_count} max={limits.max_squad} />
              </button>
              {isOpen && !out && <SquadList squad={s} changeKey={`${state.trades}:${state.replacements}`} />}
              {isOpen && myId && !(out && mine) && (mine ? trading : state.taken.includes(s.participant_id)) && (
                <div className={styles.teamDo}>
                  {mine
                    ? <a href="#trades/injury">Replace an injured player</a>
                    : <><button type="button" onClick={() => onChat(s.participant_id)}>Chat with {s.franchise_code}</button>{trading && !state.out.includes(myId) && !out && <a href={`#trades/${s.franchise_code}`}>Offer a trade</a>}</>}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <p className={styles.hint}>
        {over
          ? `Money left, in crore. OS means overseas, a green dot means online. Squads are ${limits.min_squad} to ${limits.max_squad} players. A team below ${limits.min_squad} when the first IPL match starts is out, and its players become unsold.`
          : `Purses in crore. OS means overseas, a green dot means online. A team needs ${limits.min_squad} players when the first IPL match starts, or it is out.`}
      </p>
    </section>
  );
}

interface Owned {
  player_id: number;
  name: string;
  role: string;
  ipl_team: string;
  is_overseas: boolean;
  price_lakh: number;
  acquired_via: string;
}

function SquadList({ squad, changeKey }: { squad: Squad; changeKey: string }) {
  const [players, setPlayers] = useState<Owned[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [only, setOnly] = useState<string | null>(null); // an IPL team
  // Read again whenever this team buys or loses someone.
  useEffect(() => {
    let current = true;
    void supabaseBrowser()
      .from("current_squads")
      .select("player_id, name, role, ipl_team, is_overseas, price_lakh, acquired_via")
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

  const from = FRANCHISES.map((f) => ({ code: f.code, n: (players ?? []).filter((p) => p.ipl_team === f.code).length })).filter((f) => f.n);
  const shown = (players ?? []).filter((p) => !from.some((f) => f.code === only) || p.ipl_team === only); // the last player of a team may have been traded

  if (!players) return <p className={styles.hint}>{failed ? "Couldn’t load this squad. Close it and try again." : "Loading…"}</p>;
  if (!players.length) return <p className={styles.hint}>No players yet.</p>;
  return (
    <div className={styles.squadList}>
      {from.length > 1 && (
        <div className={styles.from} role="group" aria-label="IPL team">
          <span aria-hidden="true">Their IPL teams</span>
          {from.map((f) => <button key={f.code} type="button" aria-pressed={only === f.code} aria-label={`${f.n} from ${f.code}`} onClick={() => setOnly(only === f.code ? null : f.code)}>{f.code} <b>{f.n}</b></button>)}
        </div>
      )}
      {ROLES.map((role) => {
        const group = shown.filter((p) => p.role === role);
        if (!group.length) return null;
        return (
          <div key={role}>
            <h3>{PLURAL[role]} ({group.length})</h3>
            <ul className={styles.three}>
              {group.map((p) => <li key={p.player_id}><Sticker name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} lines={[<strong key="price">₹{crore(p.price_lakh)} Cr</strong>, acquired(p.acquired_via) && <How key="how" way={acquired(p.acquired_via)} />]} /></li>)}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

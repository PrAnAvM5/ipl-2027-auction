"use client";
import { useState } from "react";
import { franchise } from "@/lib/franchises";
import type { Forecast } from "@/lib/season/forecast";
import { type Leaderboard, rankOf, type TeamPlayer } from "@/lib/season/season";
import { useRpc } from "@/lib/season/useRpc";
import room from "./room.module.css";
import styles from "./season.module.css";

export type TeamOf = (id: string | null) => { code: string; name: string; colour: string } | null;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** The league table: every team's Dream11 points so far. */
export function Table({ myId, team }: { myId: string | null; team: TeamOf }) {
  const { data: board, state } = useRpc<Leaderboard>("leaderboard", {});
  const [open, setOpen] = useState<string | null>(null);
  if (!board) return <section className={room.panel}><p className={room.hint}>{state === "failed" ? "Couldn’t load the table. Reload the page to try again." : "Loading…"}</p></section>;
  const started = board.matches_done > 0;
  return (
    <>
      {/* Before the first match everyone is level, so the forecast says more than the table. */}
      {!started && <ForecastPanel started={false} />}
      <section className={room.panel} aria-label="Leaderboard">
        {!started && <h2 className={styles.title}>Points so far</h2>}
        <p className={room.hint}>
          {started ? `After ${board.matches_done} match${board.matches_done === 1 ? "" : "es"}. Latest points are from ${day(board.last_day!)}.` : "No matches played yet, so everyone starts on 0."}
        </p>
        <ul className={room.teams}>
          {board.rows.map((r, i) => {
            const t = team(r.participant_id);
            const isOpen = open === r.participant_id;
            return (
              <li key={r.participant_id}>
                <button type="button" className={room.teamRow} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.participant_id)}>
                  <span className={styles.rank}>{started && !r.out ? rankOf(board.rows, i) : "–"}</span>
                  <i style={{ background: t?.colour }} aria-hidden="true" />
                  <span className={room.teamName}>
                    <b>{t?.code}{r.participant_id === myId ? " (you)" : ""}</b>
                    {r.out ? <small data-out="true">Out of the game</small> : <small>{cards(r.surges_left, r.kills_left)}</small>}
                  </span>
                  {started && <span className={styles.latest}>{signed(r.last_day_points)}</span>}
                  <strong>{r.points.toLocaleString("en-IN")}</strong>
                </button>
                {isOpen && <TeamPoints id={r.participant_id} />}
              </li>
            );
          })}
        </ul>
      </section>
      {started && <ForecastPanel started />}
      {started && <p className={styles.source}>Match data from <a href="https://cricsheet.org">Cricsheet</a>, usually a day or two after a match.</p>}
    </>
  );
}

const cards = (surges: number, kills: number) => `${surges} Power Surge${surges === 1 ? "" : "s"}, ${kills} Kill Switch left`;

function TeamPoints({ id }: { id: string }) {
  const { data, state } = useRpc<TeamPlayer[]>("team_points", { p_participant: id });
  if (!data) return <p className={room.hint}>{state === "failed" ? "Couldn’t load this team. Close it and try again." : "Loading…"}</p>;
  if (!data.length) return <p className={room.hint}>No players yet.</p>;
  return (
    <div className={room.squadList}>
      <ul>
        {data.map((p) => (
          <li key={p.player_id}>
            <span>{p.name}<small>{p.ipl_team}, {p.matches} match{p.matches === 1 ? "" : "es"}{p.owned ? "" : ", no longer in the squad"}</small></span>
            <span>{p.points}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Pre-season estimates. Kept apart from the table so nobody takes them for real points. */
function ForecastPanel({ started }: { started: boolean }) {
  const { data } = useRpc<Forecast | null>("forecast_view", {});
  const [who, setWho] = useState("");
  if (!data) return null;
  const teams = [...data.teams].sort((a, b) => b.p_first - a.p_first);
  const top = Math.max(...teams.map((t) => t.p90));
  const low = Math.min(...teams.map((t) => t.p10)) * 0.9;
  const at = (v: number) => ((v - low) / (top - low)) * 100;
  const code = who || (teams[0]?.team ?? "");
  return (
    <details className={styles.forecast} open={!started}>
      <summary>Pre-season forecast</summary>
      <p className={room.hint}>Estimates for the 14 league matches, made before the season. The bar shows the likely range and the mark shows the average.{data.trades_since > 0 && ` Made before the last ${data.trades_since === 1 ? "trade" : `${data.trades_since} trades`}.`}</p>
      <ul>
        {teams.map((t) => (
          <li key={t.team}>
            <b>{t.team}</b>
            <span className={styles.range} aria-hidden="true">
              <i style={{ left: `${at(t.p10)}%`, width: `${at(t.p90) - at(t.p10)}%`, background: franchise(t.team)?.colour }} />
              <em style={{ left: `${at(t.mean)}%` }} />
            </span>
            <span className={styles.chance}><b>{t.p_first < 0.005 ? "<1" : Math.round(t.p_first * 100)}%</b><small>to win</small></span>
            <small className={styles.numbers}>about {t.mean.toLocaleString("en-IN")} points, likely {t.p10.toLocaleString("en-IN")} to {t.p90.toLocaleString("en-IN")}</small>
          </li>
        ))}
      </ul>
      {data.players && (
        <section aria-label="Player forecast" className={styles.privateBox}>
          <h3>Player forecast</h3>
          <p>Only you can see this part.</p>
          <select value={code} onChange={(e) => setWho(e.target.value)} aria-label="Team">
            {teams.map((t) => <option key={t.team}>{t.team}</option>)}
          </select>
          <ul>
            {data.players.filter((p) => p.team === code).sort((a, b) => b.mean - a.mean).map((p) => (
              <li key={p.player}>
                <span>
                  {p.player}
                  <small>likely {p.p10} to {p.p90}</small>
                  {p.injury_risk && <small data-risk="true">{Math.round(p.injury_risk.prob_miss_start * 100)}% chance of missing {p.injury_risk.matches_missed} matches</small>}
                </span>
                <span>{p.mean}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </details>
  );
}

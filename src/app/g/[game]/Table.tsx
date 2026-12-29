"use client";
import { useState } from "react";
import { Badge, Sticker } from "@/components/Sticker";
import { franchise } from "@/lib/franchises";
import type { Forecast } from "@/lib/season/forecast";
import { ordinal } from "@/lib/game";
import type { ListedPlayer } from "@/lib/room/players";
import { textOn } from "@/lib/room/state";
import { type Leaderboard, matchName, provisionalLine, rankOf, type TeamPlayer } from "@/lib/season/season";
import { useRpc } from "@/lib/season/useRpc";
import room from "./room.module.css";
import styles from "./season.module.css";

export type TeamOf = (id: string | null) => { code: string; name: string; colour: string } | null;
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));

/** Where everyone stands: a podium for the first three, the others below it, then your best players and the forecast. */
export function Table({ myId, team }: { myId: string | null; team: TeamOf }) {
  const { data: board, state } = useRpc<Leaderboard>("leaderboard", {});
  const [open, setOpen] = useState<string | null>(null);
  if (!board) return <section className={room.panel}><p className={room.hint}>{state === "failed" ? "Couldn’t load the leaderboard. Reload the page to try again." : "Loading…"}</p></section>;
  const started = board.matches_done > 0;
  const podium = started && board.rows.filter((r) => !r.out).length > 3;
  const at = board.rows.findIndex((r) => r.participant_id === myId && !r.out);
  const rank = at < 0 ? 0 : rankOf(board.rows, at);
  const [first, second] = board.rows;
  const gaps = board.gaps ?? [];
  const place = rank === 1 ? `You are in front${second && second.points < first.points ? `, by ${(first.points - second.points).toLocaleString("en-IN")} points` : ""}` : rank ? `You are ${ordinal(rank)}, ${(first.points - board.rows[at].points).toLocaleString("en-IN")} points behind ${team(first.participant_id)?.code}` : null;
  const row = (r: Leaderboard["rows"][number], i: number, up: boolean) => {
    const t = team(r.participant_id);
    const isOpen = open === r.participant_id;
    const mine = r.participant_id === myId;
    const missing = gaps.filter((g) => g.participant_id === r.participant_id).length;
    return (
      <li key={r.participant_id} data-mine={mine || undefined} data-gap={missing > 0 || undefined} style={up && t ? { "--team": t.colour, "--on-team": textOn(t.colour) } as React.CSSProperties : undefined}>
        <button type="button" className={up ? styles.step : styles.row} aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : r.participant_id)}>
          {up && <Badge code={t?.code ?? "–"} size={i ? 62 : 74} />}
          <span className={styles.rank}>{started && !r.out ? rankOf(board.rows, i) : "–"}</span>
          {!up && <Badge code={t?.code ?? "–"} size={42} />}
          <span className={styles.name}>
            <b>{up ? (mine ? "You" : t?.code) : <>{t?.code}{mine ? " (you)" : ""}</>}</b>
            {missing > 0 && <small data-out="true">Points missing for {missing} player{missing === 1 ? "" : "s"}</small>}
            {r.out ? <small data-out="true">Out of the game</small> : <small>{cards(r.surges_left, r.kills_left)}</small>}
          </span>
          {started && <span className={styles.latest}>{signed(r.last_day_points)}</span>}
          <strong>{r.points.toLocaleString("en-IN")}</strong>
        </button>
        {isOpen && !up && <TeamPoints id={r.participant_id} />}
      </li>
    );
  };
  const three = podium ? board.rows.slice(0, 3) : [];
  const rest = board.rows.slice(three.length);
  const chosen = three.find((r) => r.participant_id === open);
  return (
    <>
      {!started && <ForecastPanel started={false} />}
      <section className={styles.board} aria-label="Leaderboard">
        <h2 className={room.title}>Leaderboard</h2>
        {started && place && <p className={styles.place}>{place}</p>}
        <p className={styles.after}>
          {started ? `After ${board.matches_done} match${board.matches_done === 1 ? "" : "es"}. Latest points are from ${day(board.last_day!)}.` : "No matches played yet, so everyone starts on 0."}
        </p>
        {provisionalLine(board.provisional) && <p className={styles.provisional} role="note">{provisionalLine(board.provisional)}</p>}
        {gaps.length > 0 && (
          <div className={styles.incomplete} role="note">
            <b>Not complete yet</b>
            <ul>{gaps.map((g) => <li key={`${g.match_id}-${g.player_id}`}>{team(g.participant_id)?.code}: {g.player}’s points are missing in {matchName(g)}.</li>)}</ul>
          </div>
        )}
        {podium && <ol className={styles.podium}>{three.map((r, i) => row(r, i, true))}</ol>}
        <div className={styles.white}>
          {chosen && (
            <div className={styles.chosen}>
              <h3><Badge code={team(chosen.participant_id)?.code ?? "–"} size={34} />{team(chosen.participant_id)?.name}</h3>
              <p>{cards(chosen.surges_left, chosen.kills_left)}</p>
              <TeamPoints id={chosen.participant_id} />
            </div>
          )}
          <p className={styles.heads} aria-hidden="true"><span>Team</span>{started && <span>Last day</span>}<span>Points</span></p>
          <ul className={styles.rows}>{rest.map((r, i) => row(r, i + three.length, false))}</ul>
          {started && myId && <Best id={myId} day={board.last_day} />}
        </div>
      </section>
      {started && <ForecastPanel started />}
      {started && <p className={styles.source}>Match data from <a href="https://cricsheet.org">Cricsheet</a>, usually a day or two after a match. Until then, provisional points from the scorecard at <a href="https://cricketdata.org">CricketData</a>.</p>}
    </>
  );
}

/** Your best player on a yellow banner, and the three after him. */
function Best({ id, day }: { id: string; day: string | null }) {
  const { data } = useRpc<TeamPlayer[]>("team_points", { p_participant: id }, day);
  const best = (data ?? []).filter((p) => p.points > 0).sort((a, b) => b.points - a.points).slice(0, 4);
  if (!best.length) return null;
  return (
    <section className={styles.best} aria-label="Your best players">
      <h3>Your best players</h3>
      <ul className={room.four}>{best.map((p) => <li key={p.player_id}><Sticker name={p.name} role={p.role} code={p.ipl_team} lines={[`${p.points} points`]} /></li>)}</ul>
    </section>
  );
}

const cards = (surges: number, kills: number) => `${surges} Power Surge${surges === 1 ? "" : "s"}, ${kills} Kill Switch left`;

function TeamPoints({ id }: { id: string }) {
  const { data, state } = useRpc<TeamPlayer[]>("team_points", { p_participant: id });
  if (!data) return <p className={room.hint}>{state === "failed" ? "Couldn’t load this team. Close it and try again." : "Loading…"}</p>;
  if (!data.length) return <p className={room.hint}>No players yet.</p>;
  return (
    <div className={room.squadList}>
      <ul className={room.lines}>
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

/** Pre-season estimates. Kept apart from the leaderboard so nobody takes them for real points. */
function ForecastPanel({ started }: { started: boolean }) {
  const { data } = useRpc<Forecast | null>("forecast_view", {}, null, 60_000);
  if (!data) return null;
  const teams = [...data.teams].sort((a, b) => b.p_first - a.p_first);
  const top = Math.max(...teams.map((t) => t.p90));
  const low = Math.min(...teams.map((t) => t.p10));
  const at = (v: number) => (top > low ? ((v - low) / (top - low)) * 100 : 50);
  const percent = (p: number) => (p < 0.005 ? "<1" : String(Math.round(p * 100)));
  const k = (n: number) => `${(n / 1000).toFixed(1)}k`;
  return (
    <details className={styles.forecast} data-top={!started || undefined} open={!started}>
      <summary>Pre-season forecast</summary>
      <h3>Who will win it?</h3>
      <div className={styles.shares} aria-hidden="true">
        {teams.filter((t) => t.p_first >= 0.03).map((t) => { const c = franchise(t.team)?.colour ?? "#8b93b8"; return <i key={t.team} style={{ flexGrow: t.p_first, background: c, color: textOn(c) }}>{t.p_first >= 0.12 && t.team}</i>; })}
      </div>
      <ol>
        {teams.map((t, i) => (
          <li key={t.team} data-first={i === 0 || undefined}>
            <Badge code={t.team} size={i ? 42 : 58} />
            <div>
              <p><b>{i ? t.team : `${t.team}, the favourite`}</b><span className={styles.chance}><b>{percent(t.p_first)}%</b></span></p>
              <span className={styles.range} aria-hidden="true">
                <i style={{ left: `${at(t.p10)}%`, width: `${at(t.p90) - at(t.p10)}%`, background: franchise(t.team)?.colour }} />
                <em style={{ left: `${at(t.mean)}%` }} />
              </span>
              <small>about {t.mean.toLocaleString("en-IN")} points, likely {k(t.p10)} to {k(t.p90)}</small>
            </div>
          </li>
        ))}
      </ol>
      <p className={room.hint}>The percentage is the chance to win. The bar shows the likely points in the 14 league matches, the mark the average. Estimates from before the season, not points.{data.trades_since > 0 && ` Made before the last ${data.trades_since === 1 ? "trade" : `${data.trades_since} trades`}.`}</p>
      {data.players && <PlayerForecast players={data.players} teams={teams.map((t) => t.team)} />}
    </details>
  );
}

/** For the owner alone, and only read and drawn when he asks for it. */
function PlayerForecast({ players, teams }: { players: NonNullable<Forecast["players"]>; teams: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details aria-label="Player forecast" className={styles.privateBox} onToggle={(e) => { e.stopPropagation(); setOpen(e.currentTarget.open); }}>
      <summary>Player forecast</summary>
      {open && <Forecasts players={players} teams={teams} />}
    </details>
  );
}
function Forecasts({ players, teams }: { players: NonNullable<Forecast["players"]>; teams: string[] }) {
  const { data: list } = useRpc<ListedPlayer[]>("player_list", {}, null, 60_000);
  const [code, setCode] = useState(teams[0] ?? "");
  return (
    <>
      <p>Only you can see this part. The big number is the expected points.</p>
      <select value={code} onChange={(e) => setCode(e.target.value)} aria-label="Team">
        {teams.map((t) => <option key={t}>{t}</option>)}
      </select>
      <ul className={room.players}>
        {players.filter((p) => p.team === code).sort((a, b) => b.mean - a.mean).map((p) => {
          const x = list?.find((y) => y.name === p.player);
          return (
            <li key={p.player}>
              <Sticker name={p.player} role={x?.role} code={x?.ipl_team} overseas={x?.is_overseas} tone="ink" lines={[`${p.p10} to ${p.p90}`]} foot={p.mean} />
              {p.injury_risk && <small data-risk="true">{Math.round(p.injury_risk.prob_miss_start * 100)}% chance of missing {p.injury_risk.matches_missed} matches</small>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

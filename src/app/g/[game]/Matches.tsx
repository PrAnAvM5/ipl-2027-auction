"use client";
import { useRef, useState } from "react";
import { Face } from "@/components/Sticker";
import { franchise, FRANCHISES } from "@/lib/franchises";
import { textOn } from "@/lib/room/state";
import { shortName } from "@/lib/sticker";
import { closesAt, explainPoints, explainSeason, type Gap, type Leaderboard, type Match, type MatchPlayer, pageNumbers, type Standing, standing, WHY } from "@/lib/season/season";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { ListedPlayer } from "@/lib/room/players";
import type { TeamOf } from "./Table";
import room from "./room.module.css";
import styles from "./season.module.css";

const when = (iso: string | Date) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const title = (m: Match) => `${m.home} v ${m.away}`;
const shortWhen = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** "SRH 4, RCB 2": how many players the other teams have in a match. */
function rivals(playing: ListedPlayer[], myId: string, team: TeamOf): string {
  const by = new Map<string, number>();
  for (const p of playing) by.set(p.owner_id!, (by.get(p.owner_id!) ?? 0) + 1);
  return [...by].filter(([id]) => id !== myId).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${team(id)?.code} ${n}`).join(", ");
}
const PER_PAGE = 6;
const STANDING: Partial<Record<Standing, string>> = { final: "Final", provisional: "Provisional", incomplete: "Incomplete", late: "No points yet", abandoned: "Abandoned" };
const CARD = { surge: "Power Surge", kill: "Kill Switch" } as const;

/** Upcoming matches, where the cards are played, and finished ones with everyone's points. */
export function Matches({ myId, isAdmin, isOwner, team, changeKey }: { myId: string | null; isAdmin: boolean; isOwner: boolean; team: TeamOf; changeKey: number }) {
  const { data, state, reload } = useRpc<Match[]>("match_list", {}, changeKey);
  const { data: players } = useRpc<ListedPlayer[]>("player_list", {}, changeKey);
  const [open, setOpen] = useState<number | null>();
  const [tab, setTab] = useState<"next" | "over" | null>(null);
  const [only, setOnly] = useState(""); // an IPL team, "mine" or "check"
  const [page, setPage] = useState(1);
  const top = useRef<HTMLElement>(null);
  if (!data) return <section className={room.panel}><p className={room.hint}>{state === "failed" ? "Couldn’t load the matches. Reload the page to try again." : "Loading…"}</p></section>;
  if (!data.length)
    return (
      <section className={room.panel} aria-label="Matches">
        <p className={room.hint}>The IPL 2027 fixtures aren’t out yet. Once they are, you can play your Power Surges and Kill Switch here.</p>
      </section>
    );
  const check = data.filter((m) => standing(m) === "incomplete" || m.late);
  const waiting = data.filter((m) => m.status === "scheduled"), over = data.filter((m) => m.status !== "scheduled").reverse();
  const part = tab ?? (waiting.length ? "next" : "over");
  const teams = new Set((players ?? []).filter((p) => p.owner_id === myId).map((p) => p.ipl_team));
  const filtered = only === "check" ? check : (part === "next" ? waiting : over).filter((m) => !only || (only === "mine" ? teams.has(m.home) || teams.has(m.away) : m.home === only || m.away === only));
  const pages = Math.max(1, Math.ceil(filtered.length / PER_PAGE)), now = Math.min(page, pages);
  const turn = (n: number) => { setPage(n); setOpen(undefined); top.current?.scrollIntoView(); };
  const next = waiting;
  // The next match you can still play a card on is open already.
  const shownOpen = open === undefined ? (myId && now === 1 && !only ? next.find((m) => !m.locked)?.id ?? null : null) : open;
  const row = (m: Match) => {
    const [home, away] = [m.home, m.away].map((c) => franchise(c)?.colour ?? "#8b93b8");
    const playing = m.status === "scheduled" ? (players ?? []).filter((p) => p.owner_id && (p.ipl_team === m.home || p.ipl_team === m.away)) : [];
    const mine = playing.filter((p) => p.owner_id === myId);
    const isOpen = shownOpen === m.id;
    const info = [m.stage ?? (m.match_no ? `Match ${m.match_no}` : null), when(m.starts_at)].filter(Boolean).join(", ");
    const result = m.status === "abandoned" ? "Abandoned" : m.status === "done" ? (myId ? `You ${m.totals[myId] ?? 0}` : null) : m.late ? "No points yet" : m.locked ? "Waiting for scores" : null;
    const is = standing(m);
    return (
      <li key={m.id} className={styles.card2} style={{ "--home": home, "--away": away } as React.CSSProperties}>
        <button type="button" className={styles.match} aria-expanded={isOpen} aria-label={[title(m), info, result, is !== "abandoned" && STANDING[is]].filter(Boolean).join(", ")} onClick={() => setOpen(isOpen ? null : m.id)}>
          <b style={{ color: textOn(home) }}>{m.home}</b>
          <span>{result ?? shortWhen(m.starts_at)}</span>
          <b style={{ color: textOn(away) }}>{m.away}</b>
        </button>
        <div className={styles.inside}>
          <p>{STANDING[is] && <em className={styles.tag} data-is={is}>{STANDING[is]}</em>}{info}{m.venue ? `, ${m.venue}` : ""}</p>
          {m.status === "scheduled" && myId && players && (
            <>
              <p className={styles.yours} data-none={!mine.length || undefined}><b>{mine.length ? `${mine.length} of yours play` : "None of yours play"}</b>{mine.length > 6 && ` (${mine.length - 6} not shown)`}</p>
              {mine.length > 0 && <ul className={styles.faces} aria-hidden="true">{mine.slice(0, 6).map((p) => <li key={p.id}><i><Face name={p.name} role={p.role} code={p.ipl_team} /></i>{shortName(p.name)}</li>)}</ul>}
              {playing.length > mine.length && <p>Others: {rivals(playing, myId, team)}</p>}
            </>
          )}
          {m.cards.length > 0 && (
            <ul className={styles.played} aria-label="Cards played">
              {m.cards.map((c, i) => <li key={i} data-kind={c.kind}>{team(c.participant_id)?.code} {CARD[c.kind]}{c.target ? ` on ${c.target}` : ""}</li>)}
            </ul>
          )}
          {isOpen && <Detail m={m} myId={myId} isAdmin={isAdmin} isOwner={isOwner} team={team} onChange={reload} />}
        </div>
      </li>
    );
  };
  return (
    <section ref={top} className={styles.matches} aria-label="Matches">
      <h2 className={room.title}>Matches</h2>
      <div className={styles.tabs} role="group" aria-label="Which matches">
        <button type="button" aria-pressed={part === "next" && only !== "check"} onClick={() => { setTab("next"); setPage(1); setOpen(undefined); if (only === "check") setOnly(""); }}>Coming up ({waiting.length})</button>
        <button type="button" aria-pressed={part === "over" && only !== "check"} onClick={() => { setTab("over"); setPage(1); setOpen(undefined); if (only === "check") setOnly(""); }}>Finished ({over.length})</button>
      </div>
      <select className={styles.pick} value={only} aria-label="Filter" onChange={(e) => { setOnly(e.target.value); setPage(1); setOpen(undefined); }}>
        <option value="">All IPL teams</option>
        {teams.size > 0 && <option value="mine">With players of mine</option>}
        {check.length > 0 && <option value="check">Points missing ({check.length})</option>}
        {FRANCHISES.map((f) => <option key={f.code} value={f.code}>{f.name}</option>)}
      </select>
      {filtered.length ? <ul className={styles.list}>{filtered.slice((now - 1) * PER_PAGE, now * PER_PAGE).map(row)}</ul> : <p className={styles.head}>No matches here.</p>}
      {pages > 1 && (
        <nav className={styles.pages} aria-label="Pages of matches">
          <button type="button" aria-label="Previous page" disabled={now === 1} onClick={() => turn(now - 1)}>‹</button>
          {pageNumbers(now, pages).map((n, i) => n ? <button key={n} type="button" aria-label={`Page ${n}`} aria-current={n === now ? "page" : undefined} onClick={() => turn(n)}>{n}</button> : <span key={`gap${i}`}>…</span>)}
          <button type="button" aria-label="Next page" disabled={now === pages} onClick={() => turn(now + 1)}>›</button>
        </nav>
      )}
    </section>
  );
}

type Run = (fn: string, args: Record<string, unknown>) => Promise<boolean>;

function Detail({ m, myId, isAdmin, isOwner, team, onChange }: { m: Match; myId: string | null; isAdmin: boolean; isOwner: boolean; team: TeamOf; onChange: () => void }) {
  const { data, state, reload } = useRpc<MatchPlayer[]>("match_detail", { p_match_id: m.id }, `${m.status}:${m.cards.length}`);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run: Run = async (fn, args) => {
    if (busy) return false;
    setBusy(true);
    setError(null);
    const { error } = await supabaseBrowser().rpc(fn, args);
    setBusy(false);
    if (error) setError(explainSeason(error.message));
    reload();
    onChange();
    return !error;
  };
  if (!data) return <p className={room.hint}>{state === "failed" ? "Couldn’t load this match. Close it and try again." : "Loading…"}</p>;
  return (
    <div className={styles.detail}>
      {error && <p className={room.problem} role="alert">{error}</p>}
      {m.status === "scheduled" && !m.locked && myId && <Cards m={m} players={data} myId={myId} team={team} run={run} busy={busy} />}
      {m.late && m.status === "scheduled" && <p className={styles.incomplete} role="note"><b>No points yet.</b> The match started more than 12 hours ago and neither source has it.{isOwner ? " See Manage, Season, for what the jobs reported." : ""}</p>}
      {m.status === "scheduled" && m.locked && !m.late && <p className={room.hint}>Power Surge and Kill Switch are closed. Provisional points come on match night when possible, the final ones usually a day or two later.</p>}
      {m.status === "abandoned" && <p className={room.hint}>Officially abandoned. No points count, and every Power Surge and Kill Switch used here was given back.</p>}
      {m.provisional && <p className={styles.provisional} role="note">Provisional score for {title(m)}. The final points replace it by themselves.</p>}
      {m.gaps.length > 0 && <Missing gaps={m.gaps} m={m} isAdmin={isAdmin} isOwner={isOwner} team={team} run={run} busy={busy} />}
      {m.status === "done" && <Points m={m} players={data} myId={myId} isAdmin={isAdmin} team={team} run={run} />}
      {isOwner && (m.status !== "scheduled" || m.locked) && <Abandon m={m} run={run} busy={busy} />}
      {isOwner && m.unlinked.length > 0 && <Unlinked list={m.unlinked} run={run} />}
    </div>
  );
}

function Cards({ m, players, myId, team, run, busy }: { m: Match; players: MatchPlayer[]; myId: string; team: TeamOf; run: Run; busy: boolean }) {
  const { data: board } = useRpc<Leaderboard>("leaderboard", {}, m.cards.length);
  const [armed, setArmed] = useState<"surge" | "kill" | null>(null);
  const [target, setTarget] = useState("");
  const mine = players.filter((p) => p.owner_id === myId);
  const targets = players.filter((p) => p.owner_id !== myId && !p.killed);
  const left = board?.rows.find((r) => r.participant_id === myId);
  const surged = m.cards.some((c) => c.participant_id === myId && c.kind === "surge");
  const tap = (kind: "surge" | "kill") => {
    if (armed !== kind) return setArmed(kind);
    setArmed(null);
    void run("declare_power", { p_match_id: m.id, p_kind: kind, p_target: kind === "kill" ? Number(target) : null });
  };
  return (
    <>
      <p className={room.hint}>
        {mine.length ? `Your players in this match: ${mine.map((p) => p.name).join(", ")}.` : "You have no players in this match."} Cards close {when(closesAt(m.starts_at))}.
      </p>
      {left && (
        <>
          <div className={styles.card}>
            <span><b>Power Surge</b><small>Doubles your players’ points in this match, minus points too. {left.surges_left} left.</small></span>
            <button type="button" disabled={busy || surged || left.surges_left < 1 || !mine.length} data-armed={armed === "surge"} onClick={() => tap("surge")}>
              {surged ? "Used here" : armed === "surge" ? "Tap to confirm" : "Use"}
            </button>
          </div>
          <div className={styles.card} data-kill="true">
            <span><b>Kill Switch</b><small>One rival player scores 0 in this match. {left.kills_left} left.</small></span>
            {left.kills_left > 0 && (
              <select value={target} aria-label="Player for the Kill Switch" onChange={(e) => { setTarget(e.target.value); setArmed(null); }}>
                <option value="">Choose a rival’s player</option>
                {targets.map((p) => <option key={p.player_id} value={p.player_id}>{p.name} ({team(p.owner_id)?.code})</option>)}
              </select>
            )}
            <button type="button" disabled={busy || left.kills_left < 1 || !target} data-armed={armed === "kill"} onClick={() => tap("kill")}>
              {armed === "kill" ? "Tap to confirm" : "Use"}
            </button>
          </div>
          {armed && <p className={room.hint}>This can’t be cancelled, and everyone sees it in the chat.</p>}
        </>
      )}
    </>
  );
}

function Points({ m, players, myId, isAdmin, team, run }: { m: Match; players: MatchPlayer[]; myId: string | null; isAdmin: boolean; team: TeamOf; run: Run }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [value, setValue] = useState("");
  const [everyone, setEveryone] = useState(false);
  const owned = players.filter((p) => p.owner_id);
  const mine = owned.filter((p) => p.owner_id === myId);
  const shown = everyone || !mine.length ? owned : mine;
  const totals = Object.entries(m.totals).sort((a, b) => b[1] - a[1]);
  return (
    <>
      <ul className={styles.totals} aria-label="Team points">{totals.map(([id, n]) => <li key={id} data-gap={m.gaps.some((g) => g.participant_id === id) || undefined}><i style={{ background: team(id)?.colour }} aria-hidden="true" />{team(id)?.code} <b>{n}</b></li>)}</ul>
      <ul className={styles.points}>
        {shown.map((p) => (
          <li key={p.player_id}>
            <div>
              <span>
                <b>{p.name}</b> <em>{team(p.owner_id)?.code}</em>
                <small>{p.corrected ? `Set by an admin to Dream11’s figure${p.calculated != null ? ` (was ${p.calculated})` : ""}` : explainPoints(p.breakdown)}</small>
                {(p.killed || p.surged) && <small data-kind={p.killed ? "kill" : "surge"}>{p.killed ? `Kill Switch, ${p.base} became 0` : `Power Surge, ${p.base} doubled`}</small>}
              </span>
              <strong>{p.points}</strong>
              {isAdmin && <button type="button" onClick={() => { setEdit(edit === p.player_id ? null : p.player_id); setValue(String(p.base ?? "")); }} aria-label={`Correct ${p.name}`}>Edit</button>}
            </div>
            {edit === p.player_id && (
              <form onSubmit={async (e) => { e.preventDefault(); if (await run("admin_correct_points", { p_match_id: m.id, p_player_id: p.player_id, p_points: Number(value) })) setEdit(null); }}>
                <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="text" pattern="-?\d{1,3}" required aria-label={`Dream11 points for ${p.name}`} />
                <button type="submit">Save</button>
                {p.corrected && p.calculated != null && <button type="button" onClick={async () => { if (await run("admin_correct_points", { p_match_id: m.id, p_player_id: p.player_id, p_points: null })) setEdit(null); }}>Use ours</button>}
              </form>
            )}
          </li>
        ))}
      </ul>
      {mine.length > 0 && <button type="button" className={styles.quiet} onClick={() => setEveryone(!everyone)}>{everyone ? "Show only my players" : `Show all ${owned.length} players`}</button>}
    </>
  );
}

/** Everyone sees whose points are missing; the admins can put it right. */
function Missing({ gaps, m, isAdmin, isOwner, team, run, busy }: { gaps: Gap[]; m: Match; isAdmin: boolean; isOwner: boolean; team: TeamOf; run: Run; busy: boolean }) {
  const [edit, setEdit] = useState<number | null>(null);
  const [value, setValue] = useState("");
  return (
    <div className={styles.incomplete} role="note" aria-label="Points missing">
      <b>Not complete yet</b>
      <ul>
        {gaps.map((g) => (
          <li key={g.player_id}>
            {team(g.participant_id)?.code}: the points of {g.player} are missing, because {WHY[g.why]}.
            {isAdmin && (edit === g.player_id ? (
              <form onSubmit={async (e) => { e.preventDefault(); if (await run("admin_correct_points", { p_match_id: m.id, p_player_id: g.player_id, p_points: Number(value) })) setEdit(null); }}>
                <input value={value} onChange={(e) => setValue(e.target.value)} inputMode="text" pattern="-?\d{1,3}" required aria-label={`Dream11 points for ${g.player}`} />
                <button type="submit" disabled={busy}>Save</button>
              </form>
            ) : (
              <div>
                <button type="button" onClick={() => { setEdit(g.player_id); setValue(""); }}>Enter his points</button>
                {isOwner && <button type="button" disabled={busy} onClick={() => run("admin_not_played", { p_match_id: m.id, p_player_id: g.player_id })}>He didn’t play</button>}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Abandon({ m, run, busy }: { m: Match; run: Run; busy: boolean }) {
  const [armed, setArmed] = useState(false);
  const undo = m.status === "abandoned";
  return (
    <button type="button" className={styles.quiet} disabled={busy} onClick={() => {
      if (!armed) return setArmed(true);
      setArmed(false);
      void run("admin_set_abandoned", { p_match_id: m.id, p_abandoned: !undo });
    }}>
      {armed ? "Tap again to confirm" : undo ? "It wasn’t abandoned" : "Mark as officially abandoned"}
    </button>
  );
}

/** Someone in the match the importer didn't recognise. Harmless unless a team owns him. */
function Unlinked({ list, run }: { list: Match["unlinked"]; run: Run }) {
  const { data } = useRpc<ListedPlayer[]>("player_list", {}, null, 60_000);
  const [pick, setPick] = useState<Record<string, string>>({});
  return (
    <section className={styles.unlinked} aria-label="Unknown players">
      <h3>Unknown players</h3>
      <p>These played, but aren’t linked to anyone in the app. If one is in a squad, link him. His points arrive with the next update.</p>
      {list.map((u) => (
        <div key={u.id}>
          <span>{u.name} ({u.team})</span>
          <select value={pick[u.id] ?? ""} onChange={(e) => setPick({ ...pick, [u.id]: e.target.value })} aria-label={`Who is ${u.name}?`}>
            <option value="">Not in a squad</option>
            {(data ?? []).filter((p) => p.ipl_team === u.team).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          {pick[u.id] && <button type="button" onClick={() => run("admin_link_player", { p_cricsheet_id: u.id, p_player_id: Number(pick[u.id]) })}>Link</button>}
        </div>
      ))}
    </section>
  );
}

"use client";
import { type ReactNode, useCallback, useEffect, useState } from "react";
import { FRANCHISES } from "@/lib/franchises";
import { COLOURS } from "@/lib/game";
import { formatCr } from "@/lib/money";
import { matchPlayer } from "@/lib/results";
import type { ListedPlayer } from "@/lib/room/players";
import type { AuctionRoom } from "@/lib/room/types";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { AdminGame, AdminTeam } from "./types";
import styles from "./admin.module.css";
import own from "./manage.module.css";

const ERRORS: Record<string, string> = {
  team_exists: "That team is already in the game.",
  team_taken: "Someone already has that team.",
  team_in_use: "This team already has players or messages, so it can’t be removed.",
  already_in_game: "This person already has a team in this game.",
  already_changed: "Another admin already answered this.",
  season_started: "The season has started, so this can’t change any more.",
  lot_in_progress: "A player is up right now. Finish that sale first.",
  no_sets: "Make this room’s sets first.",
  no_squads: "Nobody has any players yet.",
  sets_exist: "The marquee room already has its players.",
  auction_already_started: "This room has already started, so its sets can’t change.",
  retentions_already_recorded: "This team’s retentions are already saved.",
  too_many_capped: "At most 5 capped players can be retained.",
  too_many_uncapped: "At most 2 uncapped players can be retained.",
  player_already_owned: "One of these players already has a team.",
  owner_only: "Only the person who runs the app can do this.",
};
type Run = (fn: string, args?: Record<string, unknown>, done?: string) => Promise<unknown>;
const ROOM_NAME = { marquee: "Marquee auction", main: "Main auction" } as const;

/** Everything an admin needs to run one game, in the order it is usually done. */
export function Manage({ initial, rulebook, players }: { initial: AdminGame; rulebook: string; players: ListedPlayer[] }) {
  const [g, setG] = useState(initial);
  const [list, setList] = useState(players);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const reload = useCallback(async () => {
    const db = supabaseBrowser();
    const [a, p] = await Promise.all([db.rpc("admin_game"), db.rpc("player_list")]);
    if (a.data) setG(a.data as AdminGame);
    if (p.data) setList(p.data as ListedPlayer[]);
  }, []);
  // New requests show up without a refresh.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void reload(), 20_000);
    return () => clearInterval(t);
  }, [reload]);

  const run: Run = async (fn, args = {}, done) => {
    if (busy) return undefined;
    setBusy(true);
    setNote(null);
    const { data, error } = await supabaseBrowser().rpc(fn, args);
    if (error) setNote({ ok: false, text: ERRORS[error.message] ?? "That didn’t go through. Check your connection and try again." });
    else if (done) setNote({ ok: true, text: done });
    await reload();
    setBusy(false);
    return error ? undefined : (data ?? true);
  };

  const season = g.phase === "season" || g.phase === "trade_window";
  return (
    <main className={styles.screen}>
      <a href={`/g/${g.id}`}>Back to {g.name}</a>
      <h1>Manage {g.name}</h1>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <Requests g={g} run={run} busy={busy} />
      <Teams g={g} run={run} busy={busy} season={season} />
      <Invite g={g} run={run} busy={busy} />
      {!season && <Retentions g={g} run={run} busy={busy} players={list} />}
      {!season && <Auctions g={g} run={run} busy={busy} players={list} />}
      <Section title="Results and season">
        <p>If an auction was held outside the app, load its result here.</p>
        <a href={`/g/${g.id}/admin/results`}>Load auction result</a>
        {g.is_owner && <a href={`/g/${g.id}/admin/season`}>Load fixtures or forecast</a>}
      </Section>
      <Rules initial={rulebook} run={run} busy={busy} />
      <Look g={g} run={run} busy={busy} />
    </main>
  );
}

function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className={own.section} id={id} aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
interface Part { g: AdminGame; run: Run; busy: boolean }

/** A button that asks for a second tap, for things that are hard to take back. */
function Twice({ label, onSure, busy, sure = "Tap again to confirm" }: { label: string; onSure: () => void; busy: boolean; sure?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return <button type="button" className={own.small} disabled={busy} data-armed={armed} onClick={() => (armed ? (setArmed(false), onSure()) : setArmed(true))}>{armed ? sure : label}</button>;
}

function Requests({ g, run, busy }: Part) {
  if (!g.requests.length) return null;
  return (
    <Section title="Waiting to join">
      <ul className={own.list}>
        {g.requests.map((r) => (
          <li key={r.id}>
            <span><b>{r.display_name}</b><small>{r.email}, wants {r.code}</small></span>
            <button type="button" className={own.yes} disabled={busy} onClick={() => run("admin_decide_request", { p_id: r.id, p_approve: true }, `${r.display_name} now has ${r.code}.`)} aria-label={`Let ${r.display_name} in`}>Let in</button>
            <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_decide_request", { p_id: r.id, p_approve: false })} aria-label={`Say no to ${r.display_name}`}>No</button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Teams({ g, run, busy, season }: Part & { season: boolean }) {
  const [add, setAdd] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const free = FRANCHISES.filter((f) => !g.teams.some((t) => t.code === f.code));
  return (
    <Section title={`Teams (${g.teams.length})`}>
      {!g.teams.length && <p>Add the teams that play in this game. Then send the invite link.</p>}
      <ul className={own.list}>
        {g.teams.map((t) => (
          <li key={t.participant_id}>
            <span><b>{t.code}</b><small>{[t.display_name, t.is_admin && "admin", `${t.players} players`].filter(Boolean).join(", ")}</small></span>
            <button type="button" className={own.small} aria-expanded={open === t.participant_id} aria-label={`Change ${t.code}`} onClick={() => setOpen(open === t.participant_id ? null : t.participant_id)}>Change</button>
            {open === t.participant_id && (
              <div>
                {g.is_owner && t.taken && <Twice busy={busy} label={t.is_admin ? "Stop being admin" : "Make admin"} onSure={() => run("owner_set_admin", { p_participant: t.participant_id, p_admin: !t.is_admin })} />}
                {t.taken && <Twice busy={busy} label={`Take ${t.display_name} off this team`} onSure={() => run("admin_free_team", { p_participant: t.participant_id }, `${t.code} is free again.`)} />}
                {!t.taken && !t.players && <Twice busy={busy} label={`Remove ${t.code}`} onSure={() => run("admin_remove_team", { p_participant: t.participant_id })} />}
                {!t.taken && t.players > 0 && <p>Free. Its players stay for whoever joins next.</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
      {!season && free.length > 0 && (
        <div className={own.row}>
          <select value={add} onChange={(e) => setAdd(e.target.value)} aria-label="Team to add">
            <option value="">Choose a team</option>
            {free.map((f) => <option key={f.code} value={f.code}>{f.name}</option>)}
          </select>
          <button type="button" className={own.yes} disabled={busy || !add} onClick={async () => { if (await run("admin_add_team", { p_code: add })) setAdd(""); }}>Add team</button>
        </div>
      )}
    </Section>
  );
}

function Invite({ g, run, busy }: Part) {
  const [copied, setCopied] = useState(false);
  const url = g.invite_code && typeof window !== "undefined" ? `${window.location.origin}/join/${g.invite_code}` : null;
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({ title: g.name, text: `Join ${g.name}`, url: url! });
      else {
        await navigator.clipboard.writeText(url!);
        setCopied(true);
      }
    } catch {
      // Closing the share sheet isn't a problem. The link is on screen to copy by hand.
    }
  };
  return (
    <Section title="Invite link">
      {g.invite_code ? (
        <>
          <p>Send this to your friends. They sign in, pick a free team, and you let them in.</p>
          <input className={own.link} readOnly value={url ?? ""} suppressHydrationWarning aria-label="Invite link" onFocus={(e) => e.target.select()} />
          <div className={own.row}>
            <button type="button" className={own.yes} onClick={share}>{copied ? "Copied" : "Share link"}</button>
            <Twice busy={busy} label="Turn off" onSure={() => run("admin_new_invite", { p_open: false }, "The invite link no longer works.")} />
          </div>
        </>
      ) : (
        <>
          <p>{g.teams.some((t) => !t.taken) ? "One link for the whole game. Everyone picks their own team, and you say yes or no." : "Every team already has someone. Add or free a team before inviting."}</p>
          <button type="button" onClick={() => run("admin_new_invite", { p_open: true })} disabled={busy}>Make an invite link</button>
        </>
      )}
    </Section>
  );
}

function Retentions({ g, run, busy, players }: Part & { players: ListedPlayer[] }) {
  const [who, setWho] = useState("");
  const [picks, setPicks] = useState<number[]>([]);
  const team: AdminTeam | undefined = g.teams.find((t) => t.participant_id === who);
  const pool = players.filter((p) => p.ipl_team === team?.code && !p.owner_id);
  const chosen = picks.map((id) => pool.find((p) => p.id === id)).filter((p) => !!p);
  let capped = 0;
  const priced = chosen.map((p) => ({ p, lakh: p.is_capped ? [1800, 1400, 1100, 1800, 1400][capped++] ?? 0 : 400 }));
  if (!g.teams.length) return null;
  return (
    <Section title="Retentions">
      <p>Pick each team’s retained players in order, because the order sets the price. Up to 6: at most 5 capped and 2 uncapped. Every unused spot becomes an RTM card for the marquee auction.</p>
      <select value={who} onChange={(e) => { setWho(e.target.value); setPicks([]); }} aria-label="Team for retentions">
        <option value="">Choose a team</option>
        {g.teams.map((t) => <option key={t.participant_id} value={t.participant_id}>{t.code}{t.retained ? ` (${t.retained} saved)` : ""}</option>)}
      </select>
      {team && team.retained > 0 && <p>{team.code} has {team.retained} retained and {team.rtm_cards} RTM card{team.rtm_cards === 1 ? "" : "s"}.</p>}
      {team && !team.retained && (
        <>
          <ol className={own.picks}>
            {priced.map(({ p, lakh }) => (
              <li key={p.id}><span>{p.name}<small>{p.is_capped ? "Capped" : "Uncapped"}</small></span>{formatCr(lakh)}<button type="button" className={own.small} aria-label={`Remove ${p.name}`} onClick={() => setPicks(picks.filter((x) => x !== p.id))}>Remove</button></li>
            ))}
          </ol>
          {picks.length < 6 && (
            <select value="" onChange={(e) => setPicks([...picks, Number(e.target.value)])} aria-label="Player to retain">
              <option value="">{picks.length ? "Add another player" : "Add a player"}</option>
              {pool.filter((p) => !picks.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_capped ? "" : " (uncapped)"}</option>)}
            </select>
          )}
          <Twice busy={busy} label={picks.length ? `Save ${picks.length} for ${team.code}, ${6 - picks.length} RTM` : `${team.code} retains nobody, 6 RTM`} onSure={async () => { if (await run("admin_record_retentions", { p_participant: who, p_players: picks }, `Saved for ${team.code}.`)) setPicks([]); }} />
        </>
      )}
    </Section>
  );
}

function Auctions({ g, run, busy, players }: Part & { players: ListedPlayer[] }) {
  const [size, setSize] = useState("25");
  if (!g.teams.length) return null;
  const room = (r: AuctionRoom) => {
    const x = g.rooms[r];
    const isOpen = g.open_room === r;
    return (
      <div className={own.room} aria-label={ROOM_NAME[r]} role="group">
        <h3>{ROOM_NAME[r]}{isOpen && <em>Open</em>}</h3>
        {x ? (
          <>
            <p>{x.left} of {x.total} players still to come.</p>
            <div className={own.row}>
              {isOpen ? <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_open_room", { p_room: null }, `${ROOM_NAME[r]} closed.`)}>Close room</button>
                : <button type="button" className={own.yes} disabled={busy} onClick={() => run("admin_open_room", { p_room: r }, `${ROOM_NAME[r]} is open. Go to the auction to start the first player.`)}>Open room</button>}
              {isOpen && <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_add_unsold_set", {}, "Unsold players are at the end of the queue.")}>Bring back unsold players</button>}
            </div>
          </>
        ) : r === "marquee" ? <MarqueeList g={g} run={run} busy={busy} players={players} /> : (
          <>
            <p>Everyone who isn’t in the marquee list and isn’t retained, in random order.</p>
            <div className={own.row}>
              <label className={own.size}>Players per set<input inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
              <button type="button" className={own.yes} disabled={busy || !Number(size)} onClick={() => run("admin_build_sets", { p_set_size: Number(size), p_room: "main" }, "The main auction is ready.")}>Make the sets</button>
            </div>
          </>
        )}
      </div>
    );
  };
  return (
    <Section title="Auctions">
      <p>Two separate rooms, in any order. Only one can be open at a time, because both spend the same money.</p>
      {room("marquee")}
      {room("main")}
      <p>When both are done, start the season. That closes the auctions for this game.</p>
      <Twice busy={busy} label="Start the season" onSure={() => run("admin_start_season", {}, "The season has started.")} />
    </Section>
  );
}

/** Paste the marquee names, check them, and the room gets its players. */
function MarqueeList({ g, run, busy, players }: Part & { players: ListedPlayer[] }) {
  const [text, setText] = useState("");
  const lines = text.split(/[\n,;]/).map((x) => x.replace(/^[\s\d.)•-]+/, "").trim()).filter(Boolean);
  const found = lines.map((typed) => ({ typed, m: matchPlayer(typed, players) }));
  const bad = found.filter((x) => !("player" in x.m));
  const ids = [...new Set(found.flatMap((x) => ("player" in x.m ? [x.m.player.id] : [])))];
  return (
    <>
      <p>{g.marquee ? `${g.marquee} players are on the marquee list. ` : ""}Paste the marquee players, one per line. RTM works in this room only.</p>
      <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Marquee players" placeholder={"Rishabh Pant\nMohammed Shami"} />
      {bad.length > 0 && (
        <ul className={own.bad}>
          {bad.map((x) => <li key={x.typed}><b>{x.typed}</b> isn’t in the IPL 2027 list.{"near" in x.m && x.m.near.length ? ` Did you mean ${x.m.near.join(" or ")}?` : ""}</li>)}
        </ul>
      )}
      <button type="button" className={own.yes} disabled={busy || bad.length > 0 || (!ids.length && !g.marquee)} onClick={async () => {
        if (ids.length && !(await run("admin_set_marquee", { p_players: ids }))) return;
        await run("admin_build_sets", { p_set_size: 250, p_room: "marquee" }, "The marquee auction is ready.");
      }}>{ids.length ? `Use these ${ids.length} players` : g.marquee ? `Use the ${g.marquee} on the list` : "Use these players"}</button>
    </>
  );
}

function Rules({ initial, run, busy }: { initial: string; run: Run; busy: boolean }) {
  const [text, setText] = useState(initial);
  return (
    <Section title="Rulebook" id="rulebook">
      <p>Start a line with ## for a heading, or with a dash for a list.</p>
      <textarea rows={10} value={text} maxLength={20000} onChange={(e) => setText(e.target.value)} aria-label="Rulebook text" className={own.rules} />
      <button type="button" disabled={busy || text === initial} onClick={() => run("admin_save_rulebook", { p_text: text }, "Rulebook saved.")}>Save the rulebook</button>
    </Section>
  );
}

function Look({ g, run, busy }: Part) {
  const [name, setName] = useState(g.name);
  const [colour, setColour] = useState(g.colour);
  return (
    <Section title="Name and colour">
      <label className={own.field}>Name<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
      <div className={own.colours} role="group" aria-label="Colour">
        {COLOURS.map((c) => <button key={c} type="button" data-colour={c} aria-pressed={colour === c} aria-label={c} onClick={() => setColour(c)} />)}
      </div>
      <button type="button" disabled={busy || !name.trim() || (name === g.name && colour === g.colour)} onClick={async () => {
        if (await run("admin_update_game", { p_name: name, p_colour: colour })) window.location.reload();
      }}>Save</button>
    </Section>
  );
}

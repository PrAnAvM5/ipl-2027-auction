"use client";
import { type ReactNode, useState } from "react";
import type { ListedPlayer } from "@/lib/room/players";
import { Retentions } from "../Retentions";
import { Twice } from "./Twice";
import type { AdminGame } from "./types";
import { type Run, useAdminGame } from "./useAdmin";
import styles from "./admin.module.css";
import own from "./manage.module.css";

/** Who plays, as which team. Auctions are run on the Auction page. */
export function Manage({ initial, players }: { initial: AdminGame; players: ListedPlayer[] }) {
  const { g, list, run, busy, note } = useAdminGame(initial, players);
  return (
    <main className={styles.screen}>
      <h1>Teams</h1>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <Requests g={g} run={run} busy={busy} />
      <Leaving g={g} run={run} busy={busy} />
      <Invite g={g} run={run} busy={busy} />
      <Teams g={g} run={run} busy={busy} players={list} />
    </main>
  );
}

export function Section({ title, id, children }: { title: string; id?: string; children: ReactNode }) {
  return (
    <section className={own.section} id={id} aria-label={title}>
      <h2>{title}</h2>
      {children}
    </section>
  );
}
interface Part { g: AdminGame; run: Run; busy: boolean }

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

/** Leaving needs a yes, so nobody drops out of an auction by accident. */
function Leaving({ g, run, busy }: Part) {
  const asked = g.teams.filter((t) => t.leaving);
  if (!asked.length) return null;
  return (
    <Section title="Asked to leave">
      <p>If you say yes, the team keeps its players and becomes free for someone else.</p>
      <ul className={own.list}>
        {asked.map((t) => (
          <li key={t.participant_id}>
            <span><b>{t.display_name}</b><small>{t.code}{t.is_admin ? ", admin" : ""}</small></span>
            <button type="button" className={own.yes} disabled={busy} onClick={() => run("admin_decide_leave", { p_participant: t.participant_id, p_approve: true }, `${t.display_name} has left. ${t.code} is free.`)} aria-label={`Let ${t.display_name} leave`}>Let go</button>
            <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_decide_leave", { p_participant: t.participant_id, p_approve: false }, `${t.display_name} stays in the game.`)} aria-label={`Keep ${t.display_name}`}>No</button>
          </li>
        ))}
      </ul>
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
          <p>{g.teams.some((t) => !t.taken) ? "One link for the whole game. Everyone picks their own team, and you say yes or no." : "Every team already has someone."}</p>
          <button type="button" onClick={() => run("admin_new_invite", { p_open: true })} disabled={busy}>Make an invite link</button>
        </>
      )}
    </Section>
  );
}

function Teams({ g, run, busy, players }: Part & { players: ListedPlayer[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section title="All teams">
      <p>All ten are ready. Teams nobody takes stay hidden from the game.</p>
      <ul className={own.list}>
        {g.teams.map((t) => (
          <li key={t.participant_id}>
            <span>
              <b>{t.code}</b>
              <small>{[t.out && "Out of the game", t.taken ? t.display_name : "Free", t.is_admin && "admin", t.players > 0 && `${t.players} player${t.players === 1 ? "" : "s"}`, !t.out && t.retained > 0 && `${t.retained} retained`].filter(Boolean).join(", ")}</small>
            </span>
            <button type="button" className={own.small} aria-expanded={open === t.participant_id} aria-label={`Change ${t.code}`} onClick={() => setOpen(open === t.participant_id ? null : t.participant_id)}>{open === t.participant_id ? "Close" : "Change"}</button>
            {open === t.participant_id && (
              <div>
                {t.out ? <p>{t.code} is out. Its players are unsold.</p> : g.phase === "setup" ? <Retentions key={players.filter((p) => p.owner_id === t.participant_id && p.via === "retained").map((p) => `${p.id}:${p.price_lakh}`).join()} code={t.code} teamId={t.participant_id} rtm={t.rtm_cards} busy={busy} players={players} onSave={(ids, prices) => void run("admin_record_retentions", { p_participant: t.participant_id, p_players: ids, p_prices: prices }, `${t.code}’s retentions are saved.`)} /> : <p>The auction has started, so {t.code}’s retentions are settled.</p>}
                {g.is_owner && t.taken && <Twice busy={busy} label={t.is_admin ? "Stop being admin" : "Make admin"} onSure={() => run("owner_set_admin", { p_participant: t.participant_id, p_admin: !t.is_admin })} />}
                {!t.out && (t.taken || t.players > 0) && <Twice busy={busy} label={`Disqualify ${t.code}`} sure="Tap again: all its players become unsold" onSure={() => run("admin_disqualify", { p_participant: t.participant_id }, `${t.code} is out. Its players are unsold now.`)} />}
                {t.out && <Twice busy={busy} label={`Bring ${t.code} back`} onSure={() => run("admin_undo_disqualify", { p_participant: t.participant_id }, `${t.code} is back with its players.`)} />}
                {t.taken && <Twice busy={busy} label={`Take ${t.display_name} off this team`} onSure={() => run("admin_free_team", { p_participant: t.participant_id }, `${t.code} is free again.`)} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

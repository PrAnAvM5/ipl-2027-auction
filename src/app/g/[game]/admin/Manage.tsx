"use client";
import { type ReactNode, useState } from "react";
import { formatCr, parseCrInput } from "@/lib/money";
import type { ListedPlayer } from "@/lib/room/players";
import { retentionPrices } from "@/lib/squads";
import { saveSquads } from "./saveSquads";
import { Twice } from "./Twice";
import type { AdminGame, AdminTeam } from "./types";
import { type Run, useAdminGame } from "./useAdmin";
import styles from "./admin.module.css";
import own from "./manage.module.css";

/** People and squads. Auctions are run on the Auction page; everything rarely needed is under Game settings. */
export function Manage({ initial, players }: { initial: AdminGame; players: ListedPlayer[] }) {
  const { g, list, run, busy, note, setNote } = useAdminGame(initial, players);
  return (
    <main className={styles.screen}>
      <a href={`/g/${g.id}`}>Back to {g.name}</a>
      <h1>Manage {g.name}</h1>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <Requests g={g} run={run} busy={busy} />
      <Leaving g={g} run={run} busy={busy} />
      <Invite g={g} run={run} busy={busy} />
      <Section title="Squads">
        <p>Load retentions, whole squads or an auction result from one file. Save them again at any time.</p>
        <a className={own.button} href={`/g/${g.id}/admin/squads`}>Load squads</a>
        <div className={own.row}>
          <button type="button" className={own.small} onClick={async () => { const e = await saveSquads(g.name); if (e) setNote({ ok: false, text: e }); }}>Save squads to a file</button>
          {g.backup && <Twice busy={busy} label={g.backup.reason === "clear" ? "Undo the last clear" : "Undo the last load"} onSure={() => run("admin_restore_squads", {}, "The earlier squads are back.")} />}
        </div>
      </Section>
      <Teams g={g} run={run} busy={busy} players={list} />
      <Section title="Game settings">
        <p>Rulebook, name, colour and the marquee list{g.is_owner ? ", plus fixtures and forecast" : ""}. You can leave all of it as it is.</p>
        <a className={own.button} href={`/g/${g.id}/admin/settings`}>Open game settings</a>
      </Section>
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
    <Section title="Teams">
      <p>All ten are ready. Teams nobody takes stay hidden from the game.</p>
      <ul className={own.list}>
        {g.teams.map((t) => (
          <li key={t.participant_id}>
            <span>
              <b>{t.code}</b>
              <small>{[t.taken ? t.display_name : "Free", t.is_admin && "admin", t.players > 0 && `${t.players} player${t.players === 1 ? "" : "s"}`, t.retained > 0 && `${t.retained} retained`].filter(Boolean).join(", ")}</small>
            </span>
            <button type="button" className={own.small} aria-expanded={open === t.participant_id} aria-label={`Change ${t.code}`} onClick={() => setOpen(open === t.participant_id ? null : t.participant_id)}>{open === t.participant_id ? "Close" : "Change"}</button>
            {open === t.participant_id && (
              <div>
                <Retentions key={players.filter((p) => p.owner_id === t.participant_id && p.via === "retained").map((p) => `${p.id}:${p.price_lakh}`).join()} t={t} run={run} busy={busy} players={players} />
                {g.is_owner && t.taken && <Twice busy={busy} label={t.is_admin ? "Stop being admin" : "Make admin"} onSure={() => run("owner_set_admin", { p_participant: t.participant_id, p_admin: !t.is_admin })} />}
                {t.taken && <Twice busy={busy} label={`Take ${t.display_name} off this team`} onSure={() => run("admin_free_team", { p_participant: t.participant_id }, `${t.code} is free again.`)} />}
              </div>
            )}
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** One team's retentions, changeable at any time. The order sets the price, unless you type another one. */
function Retentions({ t, run, busy, players }: { t: AdminTeam; run: Run; busy: boolean; players: ListedPlayer[] }) {
  const saved = players.filter((p) => p.owner_id === t.participant_id && p.via === "retained").sort((a, b) => (b.price_lakh ?? 0) - (a.price_lakh ?? 0));
  const start = () => {
    const fixed = retentionPrices(saved);
    return saved.map((p, i) => ({ id: p.id, price: p.price_lakh === fixed[i] ? "" : String((p.price_lakh ?? 0) / 100) }));
  };
  const [picks, setPicks] = useState(start);
  const [problem, setProblem] = useState<string | null>(null);
  const pool = players.filter((p) => p.ipl_team === t.code && (!p.owner_id || saved.includes(p)));
  const chosen = picks.flatMap((x) => { const p = pool.find((y) => y.id === x.id); return p ? [{ p, price: x.price }] : []; });
  const fixed = retentionPrices(chosen.map((x) => x.p));
  const changed = JSON.stringify(picks) !== JSON.stringify(start());
  const save = () => {
    const prices = chosen.map((x) => (x.price.trim() ? parseCrInput(x.price) : null));
    const wrong = chosen.find((x, i) => x.price.trim() && prices[i] === null);
    if (wrong) return setProblem(`${wrong.p.name}: type a price in crore, like 14.3.`);
    void run("admin_record_retentions", { p_participant: t.participant_id, p_players: chosen.map((x) => x.p.id), p_prices: prices }, `${t.code}’s retentions are saved.`);
  };
  return (
    <div className={own.keep} role="group" aria-label={`${t.code} retentions`}>
      <h3>Retained players</h3>
      {!!chosen.length && (
        <ol className={own.picks}>
          {chosen.map(({ p, price }, i) => (
            <li key={p.id}>
              <span>{p.name}<small>{p.is_capped ? "Capped" : "Uncapped"}</small></span>
              <label><span aria-hidden="true">₹</span><input inputMode="decimal" value={price} placeholder={String(fixed[i] / 100)} aria-label={`Price for ${p.name} in crore`} onChange={(e) => { setProblem(null); setPicks(picks.map((x) => (x.id === p.id ? { ...x, price: e.target.value } : x))); }} /></label>
              <button type="button" className={own.small} aria-label={`Remove ${p.name}`} onClick={() => setPicks(picks.filter((x) => x.id !== p.id))}>Remove</button>
            </li>
          ))}
        </ol>
      )}
      {picks.length < 6 && (
        <select value="" onChange={(e) => setPicks([...picks, { id: Number(e.target.value), price: "" }])} aria-label={`Add a retained player to ${t.code}`}>
          <option value="">{picks.length ? "Add another player" : "Add a player"}</option>
          {pool.filter((p) => !picks.some((x) => x.id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_capped ? "" : " (uncapped)"}</option>)}
        </select>
      )}
      {problem && <p className={styles.error} role="alert">{problem}</p>}
      {changed && <button type="button" className={own.yes} disabled={busy} onClick={save}>Save retentions</button>}
      {!changed && !!chosen.length && <p>{chosen.length} retained for {formatCr(saved.reduce((n, p) => n + (p.price_lakh ?? 0), 0))}, {t.rtm_cards} RTM card{t.rtm_cards === 1 ? "" : "s"}.</p>}
    </div>
  );
}

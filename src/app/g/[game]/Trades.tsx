"use client";
import { useState } from "react";
import { parseCrInput } from "@/lib/money";
import type { ListedPlayer } from "@/lib/room/players";
import type { RoomState } from "@/lib/room/types";
import { explainTrade, gives, type Side, type Trade, tradeProblem, type TradesView } from "@/lib/season/trades";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { fullTime } from "@/lib/when";
import own from "./admin/manage.module.css";
import room from "./room.module.css";
import type { TeamOf } from "./Table";
import styles from "./trades.module.css";

/** Offers between two teams, and every trade that was agreed. */
export function Trades({ view, state, myId, isAdmin, team, reload }: { view: TradesView | null; state: RoomState; myId: string | null; isAdmin: boolean; team: TeamOf; reload: () => void }) {
  const [writing, setWriting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    if (busy) return false;
    setBusy(true);
    setNote(null);
    const { error } = await supabaseBrowser().rpc(fn, args);
    setNote(error ? { ok: false, text: explainTrade(error.message, error.details) } : { ok: true, text: done });
    setBusy(false);
    reload();
    return !error;
  };
  if (!view) return <section className={room.panel}><p className={room.hint}>Loading…</p></section>;
  const code = (id: string) => team(id)?.code ?? "This team";
  const forMe = view.trades.filter((t) => t.status === "open" && t.to_id === myId);
  const mine = view.trades.filter((t) => t.status === "open" && t.from_id === myId);
  const done = view.trades.filter((t) => t.status === "accepted" || t.status === "reversed");
  const closed = view.trades.filter((t) => ["ignored", "withdrawn", "ended"].includes(t.status));
  return (
    <section className={room.panel} aria-label="Trades">
      <h2 className={styles.title}>Trades</h2>
      <p className={room.hint}>Both teams must agree. Matches up to Sunday still count for the old team, and the new team scores from Monday.</p>
      {note && <p className={styles.note} data-ok={note.ok} role={note.ok ? "status" : "alert"}>{note.text}</p>}
      {!view.open && <p className={room.hint}>Trades open once the auction is over.</p>}
      {view.open && myId && !writing && <button type="button" className={styles.main} onClick={() => { setWriting(true); setNote(null); }}>New trade</button>}
      {view.open && myId && writing && (
        <NewTrade state={state} myId={myId} busy={busy} onClose={() => setWriting(false)} onSend={async (args, to) => { if (await run("trade_offer", args, `Offer sent to ${to}. Only the two of you can see it.`)) setWriting(false); }} />
      )}

      {forMe.length > 0 && (
        <section aria-label="Offers for you">
          <h3>Offers for you</h3>
          {forMe.map((t) => (
            <Deal key={t.id} t={t} team={team}>
              <p>Open until Sunday, 11:59 PM India time.</p>
              <div className={styles.answer}>
                <Accept busy={busy} onSure={() => void run("trade_answer", { p_id: t.id, p_accept: true }, `Done. The trade with ${code(t.from_id)} is agreed.`)} />
                <button type="button" className={own.small} disabled={busy} onClick={() => void run("trade_answer", { p_id: t.id, p_accept: false }, "Offer ignored. Nothing changed.")}>Ignore</button>
              </div>
            </Deal>
          ))}
        </section>
      )}
      {mine.length > 0 && (
        <section aria-label="Your offers">
          <h3>Your offers</h3>
          {mine.map((t) => (
            <Deal key={t.id} t={t} team={team}>
              <p>Waiting for {code(t.to_id)}. It ends by itself on Sunday, 11:59 PM India time.</p>
              <button type="button" className={own.small} disabled={busy} onClick={() => void run("trade_withdraw", { p_id: t.id }, "You took the offer back.")}>Take it back</button>
            </Deal>
          ))}
        </section>
      )}
      <section aria-label="Agreed trades">
        <h3>Agreed trades</h3>
        {!done.length && <p className={room.hint}>No trades yet.</p>}
        {done.map((t) => (
          <Deal key={t.id} t={t} team={team} off={t.status === "reversed"}>
            <p data-ok={t.status === "accepted"}>Agreed on <time dateTime={t.answered_at!}>{fullTime(t.answered_at!)}</time></p>
            {t.reversed_at && <p>Reversed by an admin on <time dateTime={t.reversed_at}>{fullTime(t.reversed_at)}</time></p>}
            {isAdmin && t.status === "accepted" && <Reverse busy={busy} onSure={() => void run("admin_reverse_trade", { p_id: t.id }, "Reversed. Players and money are back where they were.")} />}
          </Deal>
        ))}
      </section>
      {closed.length > 0 && (
        <details className={styles.closed}>
          <summary>Your closed offers ({closed.length})</summary>
          {closed.map((t) => <Deal key={t.id} t={t} team={team} off><p>{outcome(t, myId, code)}</p></Deal>)}
        </details>
      )}
    </section>
  );
}

function outcome(t: Trade, myId: string | null, code: (id: string) => string): string {
  if (t.status === "ignored") return t.to_id === myId ? "You ignored this." : `${code(t.to_id)} ignored this.`;
  if (t.status === "withdrawn") return t.from_id === myId ? "You took this back." : `${code(t.from_id)} took this back.`;
  return "Ended without an answer, or one of the players was traded first.";
}

/** Both sides of a trade, with exactly what each hands over. */
function Deal({ t, team, off, children }: { t: Trade; team: TeamOf; off?: boolean; children: React.ReactNode }) {
  return (
    <article className={styles.deal} data-off={off}>
      <div className={styles.sides}>
        {(["from", "to"] as const).map((side) => {
          const x = team(side === "from" ? t.from_id : t.to_id);
          const g = gives(t, side);
          return (
            <div key={side} style={{ borderColor: x?.colour }}>
              <h4>{x?.code} gives</h4>
              <ul>
                {g.players.map((n) => <li key={n}>{n}</li>)}
                {g.lakh > 0 && <li>₹{g.lakh / 100} Cr</li>}
              </ul>
            </div>
          );
        })}
      </div>
      {children}
    </article>
  );
}

function Accept({ busy, onSure }: { busy: boolean; onSure: () => void }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" className={own.yes} disabled={busy} onClick={() => (armed ? (setArmed(false), onSure()) : setArmed(true))} onBlur={() => setArmed(false)}>{armed ? "Tap again to accept" : "Accept"}</button>;
}

function Reverse({ busy, onSure }: { busy: boolean; onSure: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={own.small} onClick={() => setAsking(true)}>Reverse this trade</button>;
  return (
    <div className={styles.sure} role="group" aria-label="Reverse this trade">
      <p>Reverse this trade? The players and any money go back. Points already earned stay where they are.</p>
      <div className={styles.answer}>
        <button type="button" className={styles.danger} disabled={busy} onClick={() => { setAsking(false); onSure(); }}>Yes, reverse it</button>
        <button type="button" className={own.small} onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}

function NewTrade({ state, myId, busy, onClose, onSend }: { state: RoomState; myId: string; busy: boolean; onClose: () => void; onSend: (args: Record<string, unknown>, to: string) => void }) {
  const { data: list } = useRpc<ListedPlayer[]>("player_list", {}, state.trades);
  const [other, setOther] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [money, setMoney] = useState({ me: "", them: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const me = state.squads.find((s) => s.participant_id === myId);
  const them = state.squads.find((s) => s.participant_id === other);
  if (!me) return null;
  const of = (id: string) => (list ?? []).filter((p) => p.owner_id === id);
  const out = (id: string) => of(id).filter((p) => picked.includes(p.id));
  const lakh = (s: string) => (!s.trim() || Number(s) === 0 ? 0 : parseCrInput(s));
  const side = (s: typeof me, typed: string): Side => ({ code: s.franchise_code, purse: s.purse_lakh, squad: s.squad_count, overseas: s.overseas_count, out: out(s.participant_id), money: lakh(typed) });
  const clear = () => setProblem(null);
  const summary = (id: string, typed: string) => [...out(id).map((p) => p.name), ...(lakh(typed) ? [`₹${lakh(typed)! / 100} Cr`] : [])].join(" + ") || "nothing yet";
  const send = () => {
    if (!them) return setProblem("Choose a team first.");
    const p = tradeProblem(side(me, money.me), side(them, money.them), { squad: state.limits.max_squad, overseas: state.limits.max_overseas });
    if (p) return setProblem(p);
    onSend({ p_to: other, p_give: out(myId).map((x) => x.id), p_get: out(other).map((x) => x.id), p_give_lakh: lakh(money.me), p_get_lakh: lakh(money.them) }, them.franchise_code);
  };
  const half = (s: typeof me, which: "me" | "them") => (
    <fieldset className={styles.half}>
      <legend>{which === "me" ? "You give" : `You get from ${s.franchise_code}`}</legend>
      {out(s.participant_id).length > 0 && (
        <ul className={styles.picked}>
          {out(s.participant_id).map((p) => (
            <li key={p.id}>{p.name}<button type="button" className={own.small} aria-label={`Remove ${p.name}`} onClick={() => { clear(); setPicked(picked.filter((x) => x !== p.id)); }}>Remove</button></li>
          ))}
        </ul>
      )}
      <select value="" aria-label={which === "me" ? "Add a player you give" : `Add a player from ${s.franchise_code}`} onChange={(e) => { clear(); setPicked([...picked, Number(e.target.value)]); }}>
        <option value="">{out(s.participant_id).length ? "Add another player" : "Add a player"}</option>
        {of(s.participant_id).filter((p) => !picked.includes(p.id)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {s.purse_lakh > 0 ? (
        <label>Money too, in crore ({s.franchise_code} has ₹{s.purse_lakh / 100} Cr)
          <input inputMode="decimal" value={money[which]} placeholder="0" onChange={(e) => { clear(); setMoney({ ...money, [which]: e.target.value }); }} />
        </label>
      ) : <p>{s.franchise_code} has no money left, so only players.</p>}
    </fieldset>
  );
  return (
    <form className={styles.form} aria-label="New trade" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <label>Trade with
        <select value={other} onChange={(e) => { clear(); setPicked(picked.filter((x) => out(myId).some((p) => p.id === x))); setMoney({ ...money, them: "" }); setOther(e.target.value); }}>
          <option value="">Choose a team</option>
          {state.squads.filter((s) => s.participant_id !== myId).map((s) => <option key={s.participant_id} value={s.participant_id}>{s.franchise_code}, {s.display_name}</option>)}
        </select>
      </label>
      {them && (
        <>
          {half(me, "me")}
          {half(them, "them")}
          <p className={styles.sum}>You give <b>{summary(myId, money.me)}</b> and get <b>{summary(other, money.them)}</b>.</p>
        </>
      )}
      {problem && <p className={styles.note} data-ok={false} role="alert">{problem}</p>}
      <div className={styles.answer}>
        {them && <button type="submit" className={own.yes} disabled={busy}>{busy ? "Sending…" : "Send the offer"}</button>}
        <button type="button" className={own.small} onClick={onClose}>Close</button>
      </div>
    </form>
  );
}

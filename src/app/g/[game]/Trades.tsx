"use client";
import { useState } from "react";
import { Badge, Sticker } from "@/components/Sticker";
import { shortFigures } from "@/lib/room/figures";
import { parseCrInput } from "@/lib/money";
import type { ListedPlayer } from "@/lib/room/players";
import type { RoomState } from "@/lib/room/types";
import { explainTrade, gives, type Replacement, type Side as TradeSide, type Trade, priceDifference, tradeProblem, type TradesView } from "@/lib/season/trades";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { fullTime } from "@/lib/when";
import own from "./admin/manage.module.css";
import room from "./room.module.css";
import { Pick } from "./Pick";
import type { TeamOf } from "./Table";
import styles from "./trades.module.css";

/** Back to the plain page. Replacing the address keeps the phone's back button from opening a sent form again. */
const closeForm = () => window.location.replace("#trades");

type Who = (id: number | null, name: string) => ListedPlayer | undefined;

/** Offers between two teams, injury replacements, and everything that was agreed. `part` is the open form: "new", a team, or "injury". */
export function Trades({ view, swaps, part, online, state, myId, isAdmin, team, reload }: { view: TradesView | null; swaps: Replacement[]; part: string; online: ReadonlySet<string>; state: RoomState; myId: string | null; isAdmin: boolean; team: TeamOf; reload: () => void }) {
  const { data: list } = useRpc<ListedPlayer[]>("player_list", {}, null, 60_000);
  const who: Who = (id, name) => list?.find((p) => (id === null ? p.name === name : p.id === id));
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
  const canTrade = view.open && !!myId && !state.out.includes(myId);
  const forMe = view.trades.filter((t) => t.status === "open" && t.to_id === myId);
  const mine = view.trades.filter((t) => t.status === "open" && t.from_id === myId);
  const agreed = view.trades.filter((t) => t.status === "accepted"), reversed = view.trades.filter((t) => t.status === "reversed");
  const asked = swaps.filter((r) => r.status === "open");
  const settled = swaps.filter((r) => r.status === "approved" || r.status === "reversed");
  const refused = swaps.filter((r) => r.participant_id === myId && r.status === "declined");
  const closed = view.trades.filter((t) => ["ignored", "withdrawn", "ended"].includes(t.status));
  return (
    <section className={`${room.panel} ${styles.list}`} aria-label="Trades">
      {note && <p className={styles.note} data-ok={note.ok} role={note.ok ? "status" : "alert"}>{note.text}</p>}
      {!view.open && <p className={room.hint}>Trades open once the auction is over.</p>}
      {canTrade && !part && (
        <div className={styles.start}>
          <a href="#trades/new">New trade</a>
          <a href="#trades/injury">Replace an injured player</a>
        </div>
      )}
      {canTrade && part === "injury" && (
        <Replace state={state} myId={myId} busy={busy} onSend={async (args) => { if (await run("replacement_ask", args, "Request sent. An admin checks the injury and answers.")) closeForm(); }} />
      )}
      {canTrade && part && part !== "injury" && (
        <NewTrade key={part} start={state.squads.find((s) => s.franchise_code === part && s.participant_id !== myId)?.participant_id ?? ""} state={state} myId={myId} team={team} online={online} busy={busy} onSend={async (args, to) => { if (await run("trade_offer", args, `Offer sent to ${to}. Only the two of you can see it.`)) closeForm(); }} />
      )}

      {asked.length > 0 && (
        <section aria-label="Injury requests">
          <h3>Injury requests</h3>
          {asked.map((r) => (
            <Injury key={r.id} r={r} team={team} who={who}>
              {isAdmin && <p>Say yes only if {r.out} is officially out for the whole IPL season.</p>}
              {r.participant_id === myId && !isAdmin && <p>Waiting for an admin.</p>}
              <div className={styles.answer}>
                {isAdmin && <Accept busy={busy} label="Approve" sure="Tap again to approve" onSure={() => void run("admin_decide_replacement", { p_id: r.id, p_approve: true }, `Done. ${r.in} plays for ${code(r.participant_id)} from the next match.`)} />}
                {isAdmin && r.participant_id !== myId && <button type="button" className={own.small} disabled={busy} onClick={() => void run("admin_decide_replacement", { p_id: r.id, p_approve: false }, "Request refused. Nothing changed.")}>No</button>}
                {r.participant_id === myId && <button type="button" className={own.small} disabled={busy} onClick={() => void run("replacement_withdraw", { p_id: r.id }, "You took the request back.")}>Take it back</button>}
              </div>
            </Injury>
          ))}
        </section>
      )}

      {forMe.length > 0 && (
        <section aria-label="Offers for you">
          <h3>Offers for you</h3>
          {forMe.map((t) => (
            <Deal key={t.id} t={t} team={team} who={who}>
              <p>If you accept, it is final: only an admin can reverse it. Open until Sunday, 11:59 PM India time.</p>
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
            <Deal key={t.id} t={t} team={team} who={who}>
              <p>Waiting for {code(t.to_id)}. It ends by itself on Sunday, 11:59 PM India time.</p>
              <button type="button" className={own.small} disabled={busy} onClick={() => void run("trade_withdraw", { p_id: t.id }, "You took the offer back.")}>Take it back</button>
            </Deal>
          ))}
        </section>
      )}
      <section aria-label="Agreed trades">
        <h3>Agreed trades</h3>
        {!agreed.length && <p className={room.hint}>No trades yet.</p>}
        {agreed.map((t) => (
          <Deal key={t.id} t={t} team={team} who={who}>
            <p data-ok="true">Agreed on <time dateTime={t.answered_at!}>{fullTime(t.answered_at!)}</time></p>
            {isAdmin && <Reverse busy={busy} onSure={() => void run("admin_reverse_trade", { p_id: t.id }, "Reversed. Players and money are back where they were.")} />}
          </Deal>
        ))}
      </section>
      {reversed.length > 0 && (
        <section aria-label="Reversed trades">
          <h3>Reversed trades</h3>
          {reversed.map((t) => (
            <Deal key={t.id} t={t} team={team} who={who} off>
              <p>Agreed on <time dateTime={t.answered_at!}>{fullTime(t.answered_at!)}</time></p>
              {t.reversed_at && <p>Reversed by an admin on <time dateTime={t.reversed_at}>{fullTime(t.reversed_at)}</time></p>}
            </Deal>
          ))}
        </section>
      )}
      {settled.length + refused.length > 0 && (
        <section aria-label="Injury replacements">
          <h3>Injury replacements</h3>
          {[...refused, ...settled].map((r) => (
            <Injury key={r.id} r={r} team={team} who={who} off={r.status !== "approved"}>
              <p data-ok={r.status === "approved"}>{r.status === "declined" ? "An admin said no on" : "Approved on"} <time dateTime={r.decided_at!}>{fullTime(r.decided_at!)}</time></p>
              {r.reversed_at && <p>Reversed by an admin on <time dateTime={r.reversed_at}>{fullTime(r.reversed_at)}</time></p>}
              {isAdmin && r.status === "approved" && <Reverse busy={busy} label="Reverse this replacement" text={`${r.out} comes back and ${r.in} is free again. Points already earned stay where they are.`} onSure={() => void run("admin_reverse_replacement", { p_id: r.id }, `Reversed. ${r.out} is back.`)} />}
            </Injury>
          ))}
        </section>
      )}
      {closed.length > 0 && (
        <details className={styles.closed}>
          <summary>Your closed offers ({closed.length})</summary>
          {closed.map((t) => <Deal key={t.id} t={t} team={team} who={who} off><p>{outcome(t, myId, code)}</p></Deal>)}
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
function Deal({ t, team, who, off, children }: { t: Trade; team: TeamOf; who: Who; off?: boolean; children: React.ReactNode }) {
  return (
    <article className={styles.deal} data-off={off}>
      <div className={styles.sides} data-arrow="⇄">
        {(["from", "to"] as const).map((side) => {
          const x = team(side === "from" ? t.from_id : t.to_id);
          const g = gives(t, side);
          return (
            <div key={side}>
              <h4><Badge code={x?.code ?? "–"} size={34} />{x?.code} gives</h4>
              <ul>
                {t.players.filter((p) => p.giver_id === (side === "from" ? t.from_id : t.to_id)).map((p) => <Man key={p.id} p={who(p.id, p.name)} name={p.name} />)}
                {g.diff > 0 && <li>₹{g.diff / 100} Cr price difference</li>}
                {g.lakh > 0 && <li>₹{g.lakh / 100} Cr{t.players.some((p) => p.giver_id === (side === "from" ? t.from_id : t.to_id)) && t.players.some((p) => p.giver_id !== (side === "from" ? t.from_id : t.to_id)) ? " extra" : ""}</li>}
              </ul>
            </div>
          );
        })}
      </div>
      {children}
    </article>
  );
}

/** One player who changes hands. Never his price: only what is traded is shown. */
function Man({ p, name }: { p?: ListedPlayer; name: string }) {
  return <li data-man="true"><Sticker name={name} role={p?.role} code={p?.ipl_team} overseas={p?.is_overseas} lines={[p && (p.role === "Wicketkeeper" ? "Keeper" : p.role), p && shortFigures(p.name, p.role)]} /></li>;
}

/** Who goes out and who comes in. */
function Injury({ r, team, who, off, children }: { r: Replacement; team: TeamOf; who: Who; off?: boolean; children: React.ReactNode }) {
  const t = team(r.participant_id);
  return (
    <article className={styles.deal} data-off={off}>
      <div className={styles.sides}>
        <div><h4><Badge code={t?.code ?? "–"} size={34} />Injured</h4><ul><Man p={who(null, r.out)} name={r.out} /></ul></div>
        <div><h4>Instead</h4><ul><Man p={who(null, r.in)} name={r.in} /></ul></div>
      </div>
      {children}
    </article>
  );
}

function Accept({ busy, label = "Accept", sure = "Tap again to accept", onSure }: { busy: boolean; label?: string; sure?: string; onSure: () => void }) {
  const [armed, setArmed] = useState(false);
  return <button type="button" className={own.yes} disabled={busy} onClick={() => (armed ? (setArmed(false), onSure()) : setArmed(true))} onBlur={() => setArmed(false)}>{armed ? sure : label}</button>;
}

function Reverse({ busy, label = "Reverse this trade", text = "The players and any money go back. Points already earned stay where they are.", onSure }: { busy: boolean; label?: string; text?: string; onSure: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={own.small} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className={styles.sure} role="group" aria-label={label}>
      <p>{label}? {text}</p>
      <div className={styles.answer}>
        <button type="button" className={styles.danger} disabled={busy} onClick={() => { setAsking(false); onSure(); }}>Yes, reverse it</button>
        <button type="button" className={own.small} onClick={() => setAsking(false)}>Keep it</button>
      </div>
    </div>
  );
}

/** The chosen stickers of one side, and the empty place that opens the album. */
function Side({ label, chosen, add, onOpen, onRemove }: { label: string; chosen: ListedPlayer[]; add: string; onOpen: () => void; onRemove?: (id: number) => void }) {
  return (
    <ul className={styles.stack} aria-label={label}>
      {chosen.map((p) => (
        <li key={p.id}>
          <Sticker name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} lines={[p.role === "Wicketkeeper" ? "Keeper" : p.role, shortFigures(p.name, p.role)]} />
          {onRemove && <button type="button" aria-label={`Remove ${p.name}`} onClick={() => onRemove(p.id)}><svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="3" strokeLinecap="round" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" /></svg></button>}
        </li>
      ))}
      <li><button type="button" className={styles.place} data-small={chosen.length > 0 || undefined} aria-label={add} onClick={onOpen}><b aria-hidden="true">+</b>{!chosen.length ? "Add a player" : onRemove ? "Add" : "Change"}</button></li>
    </ul>
  );
}

/** The new player costs what the injured one did, so the form only asks who. */
function Replace({ state, myId, busy, onSend }: { state: RoomState; myId: string; busy: boolean; onSend: (args: Record<string, unknown>) => void }) {
  const { data: list } = useRpc<ListedPlayer[]>("player_list", {}, `${state.trades}:${state.replacements}`);
  const [out, setOut] = useState<number | null>(null);
  const [into, setInto] = useState<number | null>(null);
  const [album, setAlbum] = useState<"out" | "in" | null>(null);
  const hurt = list?.find((p) => p.id === out), fresh = list?.find((p) => p.id === into);
  return (
    <form className={styles.form} aria-label="Replace an injured player" onSubmit={(e) => { e.preventDefault(); if (hurt && fresh) onSend({ p_out: hurt.id, p_in: fresh.id }); }}>
      <h3>Replace an injured player</h3>
      <p>Only for a player who is officially out for the whole IPL season. An admin has to agree.</p>
      <div className={styles.table}>
        <div><h4>Injured</h4><Side label="Injured player" add="Choose the injured player" chosen={hurt ? [hurt] : []} onOpen={() => setAlbum("out")} /></div>
        <i aria-hidden="true">→</i>
        <div><h4>Instead</h4><Side label="New player" add="Choose the new player" chosen={fresh ? [fresh] : []} onOpen={() => setAlbum("in")} /></div>
      </div>
      {hurt && fresh && <p className={styles.sum}><b>{fresh.name}</b> replaces <b>{hurt.name}</b> at the same price, ₹{(hurt.price_lakh ?? 0) / 100} Cr. Your money doesn’t change.</p>}
      <div className={styles.answer}>
        {hurt && fresh && <button type="submit" className={own.yes} disabled={busy}>{busy ? "Sending…" : "Ask an admin"}</button>}
        <button type="button" className={own.small} onClick={closeForm}>Close</button>
      </div>
      {album === "out" && <Pick one title="Who is injured?" hint="Your squad" players={(list ?? []).filter((p) => p.owner_id === myId)} picked={out ? [out] : []} onTap={(p) => setOut(p.id)} onClose={() => setAlbum(null)} />}
      {album === "in" && <Pick one title="Who comes in?" hint="Everyone without a team" players={(list ?? []).filter((p) => !p.owner_id)} picked={into ? [into] : []} onTap={(p) => setInto(p.id)} onClose={() => setAlbum(null)} />}
    </form>
  );
}

function NewTrade({ start, state, myId, team, online, busy, onSend }: { start: string; state: RoomState; myId: string; team: TeamOf; online: ReadonlySet<string>; busy: boolean; onSend: (args: Record<string, unknown>, to: string) => void }) {
  const { data: list } = useRpc<ListedPlayer[]>("player_list", {}, `${state.trades}:${state.replacements}`);
  const [other, setOther] = useState(start);
  const [picked, setPicked] = useState<number[]>([]);
  const [money, setMoney] = useState({ me: "", them: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const [album, setAlbum] = useState<"me" | "them" | null>(null);
  const me = state.squads.find((s) => s.participant_id === myId);
  const them = state.squads.find((s) => s.participant_id === other);
  if (!me) return null;
  const of = (id: string) => (list ?? []).filter((p) => p.owner_id === id);
  const out = (id: string) => of(id).filter((p) => picked.includes(p.id));
  const lakh = (s: string) => (!s.trim() || Number(s) === 0 ? 0 : parseCrInput(s));
  const side = (s: typeof me, typed: string): TradeSide => ({ code: s.franchise_code, purse: s.purse_lakh, squad: s.squad_count, overseas: s.overseas_count, out: out(s.participant_id).map((p) => ({ is_overseas: p.is_overseas, price: p.price_lakh ?? 0 })), money: lakh(typed) });
  const clear = () => setProblem(null);
  const tap = (id: number) => { clear(); setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]); };
  const summary = (id: string, typed: string) => [...out(id).map((p) => p.name), ...(lakh(typed) ? [`₹${lakh(typed)! / 100} Cr`] : [])].join(" + ") || "nothing yet";
  const send = () => {
    if (!them) return setProblem("Choose a team first.");
    const p = tradeProblem(side(me, money.me), side(them, money.them), { squad: state.limits.max_squad, overseas: state.limits.max_overseas });
    if (p) return setProblem(p);
    onSend({ p_to: other, p_give: out(myId).map((x) => x.id), p_get: out(other).map((x) => x.id), p_give_lakh: lakh(money.me), p_get_lakh: lakh(money.them) }, them.franchise_code);
  };
  const [a, b] = [lakh(money.me), lakh(money.them)];
  const both = !!them && out(myId).length > 0 && out(other).length > 0;
  const diff = both ? priceDifference(side(me, ""), side(them, "")) : null;
  const net = a === null || b === null ? null : (diff ?? 0) + a - b;
  const [gone, come] = [out(myId), out(other)];
  const half = (s: typeof me, which: "me" | "them") => (
    <div>
      <h4><Badge code={s.franchise_code} size={34} />{which === "me" ? "You give" : "You get"}</h4>
      <Side label={which === "me" ? "You give" : `You get from ${s.franchise_code}`} chosen={out(s.participant_id)} add={which === "me" ? "Add a player you give" : `Add a player from ${s.franchise_code}`} onOpen={() => setAlbum(which)} onRemove={tap} />
      {s.purse_lakh > 0 ? (
        <label>{both ? "Extra money" : "Money"}, in crore
          <input inputMode="decimal" value={money[which]} placeholder="0" onChange={(e) => { clear(); setMoney({ ...money, [which]: e.target.value }); }} />
          <small>{s.franchise_code} has ₹{s.purse_lakh / 100} Cr</small>
        </label>
      ) : <p>{s.franchise_code} has no money left.</p>}
    </div>
  );
  return (
    <form className={styles.form} aria-label="New trade" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <h3>New trade</h3>
      <div className={styles.with} role="group" aria-label="Trade with">
        {state.squads.filter((s) => s.participant_id !== myId && state.taken.includes(s.participant_id) && !state.out.includes(s.participant_id)).map((s) => (
          <button key={s.participant_id} type="button" aria-pressed={other === s.participant_id} aria-label={`${s.franchise_code}, ${s.display_name}`} onClick={() => { clear(); setPicked(picked.filter((x) => gone.some((p) => p.id === x))); setMoney({ ...money, them: "" }); setOther(s.participant_id); }}>
            <Badge code={s.franchise_code} size={48} online={online.has(s.participant_id)} />
          </button>
        ))}
      </div>
      {!them && <p>Choose the team you want to trade with. A green dot means they are online.</p>}
      {them && (
        <>
          <div className={styles.table}>
            {half(me, "me")}
            <i aria-hidden="true">⇄</i>
            {half(them, "them")}
          </div>
          <p className={styles.sum}>You give <b>{summary(myId, money.me)}</b> and get <b>{summary(other, money.them)}</b>.</p>
          {picked.length > 0 && (
            <div className={styles.total}>
              {diff !== null && <p>Price difference: <b>{diff ? `${diff > 0 ? me.franchise_code : them.franchise_code} pays ₹${Math.abs(diff) / 100} Cr` : "none"}</b></p>}
              {diff !== null && net !== null && !!(a || b) && <p>With the extra money: <b>{net ? `${net > 0 ? me.franchise_code : them.franchise_code} pays ₹${Math.abs(net) / 100} Cr in all` : "nobody pays anything"}</b></p>}
              {net !== null && (
                <ul aria-label="You after this trade">
                  <li><small>Your purse after</small><b>₹{(me.purse_lakh - net) / 100} Cr</b></li>
                  <li><small>Squad</small><b>{me.squad_count - gone.length + come.length} of {state.limits.max_squad}</b></li>
                  <li><small>Overseas</small><b>{me.overseas_count - gone.filter((p) => p.is_overseas).length + come.filter((p) => p.is_overseas).length} of {state.limits.max_overseas}</b></li>
                </ul>
              )}
            </div>
          )}
        </>
      )}
      {problem && <p className={styles.note} data-ok={false} role="alert">{problem}</p>}
      <div className={styles.answer}>
        {them && <button type="submit" className={own.yes} disabled={busy}>{busy ? "Sending…" : "Send the offer"}</button>}
        <button type="button" className={own.small} onClick={closeForm}>Close</button>
      </div>
      <details className={styles.how}><summary>How trades work</summary><p>Players for players, or money for a player. When players are traded for each other, the difference between their auction prices is paid by itself. Both teams must agree. The old teams keep the points up to Sunday, and the new ones score from Monday.</p></details>
      {album === "me" && <Pick title="You give" hint={`${team(myId)?.name ?? "Your squad"}. Tap everyone you want to trade`} players={of(myId)} picked={gone.map((p) => p.id)} onTap={(p) => tap(p.id)} onClose={() => setAlbum(null)} />}
      {album === "them" && them && <Pick title="You get" hint={`${team(other)?.name ?? them.franchise_code}. Tap everyone you want`} players={of(other)} picked={come.map((p) => p.id)} onTap={(p) => tap(p.id)} onClose={() => setAlbum(null)} />}
    </form>
  );
}

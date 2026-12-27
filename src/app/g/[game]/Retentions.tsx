"use client";
import { useState } from "react";
import { Sticker } from "@/components/Sticker";
import { shortFigures } from "@/lib/room/figures";
import { formatCr, parseCrInput } from "@/lib/money";
import type { ListedPlayer } from "@/lib/room/players";
import type { Squad } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import { retentionPrices, rtmLeft } from "@/lib/squads";
import { useRun } from "./admin/useAdmin";
import styles from "./admin/admin.module.css";
import own from "./admin/manage.module.css";
import game from "./game.module.css";

/** One team's retentions, changeable until the first player is up. The order sets the price; `fixedPrices` hides the box for another one. */
export function Retentions({ code, teamId, rtm, busy, players, fixedPrices, onSave }: { code: string; teamId: string; rtm: number; busy: boolean; players: ListedPlayer[]; fixedPrices?: boolean; onSave: (ids: number[], prices: (number | null)[]) => void }) {
  const saved = players.filter((p) => p.owner_id === teamId && p.via === "retained").sort((a, b) => (b.price_lakh ?? 0) - (a.price_lakh ?? 0));
  const start = () => {
    const fixed = retentionPrices(saved);
    return saved.map((p, i) => ({ id: p.id, price: p.price_lakh === fixed[i] ? "" : String((p.price_lakh ?? 0) / 100) }));
  };
  const [picks, setPicks] = useState(start);
  const [problem, setProblem] = useState<string | null>(null);
  const pool = players.filter((p) => p.ipl_team === code && (!p.owner_id || saved.includes(p)));
  const chosen = picks.flatMap((x) => { const p = pool.find((y) => y.id === x.id); return p ? [{ p, price: x.price }] : []; });
  const fixed = retentionPrices(chosen.map((x) => x.p));
  const changed = JSON.stringify(picks) !== JSON.stringify(start());
  const save = () => {
    const prices = chosen.map((x) => (x.price.trim() ? parseCrInput(x.price) : null));
    const wrong = chosen.find((x, i) => x.price.trim() && prices[i] === null);
    if (wrong) return setProblem(`${wrong.p.name}: type a price in crore, like 14.3.`);
    onSave(chosen.map((x) => x.p.id), prices);
  };
  const chooser = (label: string, first: string) => (
    <select value="" onChange={(e) => setPicks([...picks, { id: Number(e.target.value), price: "" }])} aria-label={label}>
      <option value="">{first}</option>
      {pool.filter((p) => !picks.some((x) => x.id === p.id)).map((p) => { const f = fixedPrices && shortFigures(p.name, p.role); return <option key={p.id} value={p.id}>{p.name}{p.is_capped ? "" : " (uncapped)"}{f ? `, ${f}` : ""}</option>; })}
    </select>
  );
  return (
    <div className={own.keep} role="group" aria-label={`${code} retentions`}>
      <h3>Retained players</h3>
      {fixedPrices && (
        <ol className={own.stickers}>
          {chosen.map(({ p }, i) => (
            <li key={p.id}>
              <Sticker name={p.name} role={p.role} code={p.ipl_team} overseas={p.is_overseas} tone="ink" lines={[p.is_capped ? "Capped" : "Uncapped", shortFigures(p.name, p.role)]} foot={formatCr(p.price_lakh !== null && !changed ? p.price_lakh : fixed[i])} />
              <button type="button" className={own.small} aria-label={`Remove ${p.name}`} onClick={() => setPicks(picks.filter((x) => x.id !== p.id))}>Remove</button>
            </li>
          ))}
          {Array.from({ length: 6 - chosen.length }, (_, i) => (
            <li key={`free${chosen.length + i}`} data-free="true">
              <b aria-hidden="true">+</b><span aria-hidden="true">Tap to choose</span>
              {chooser(i ? `Place ${chosen.length + i + 1} for ${code}` : `Add a retained player to ${code}`, "Choose a player")}
            </li>
          ))}
        </ol>
      )}
      {!fixedPrices && !!chosen.length && (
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
      {!fixedPrices && picks.length < 6 && chooser(`Add a retained player to ${code}`, picks.length ? "Add another player" : "Add a player")}
      {problem && <p className={styles.error} role="alert">{problem}</p>}
      {changed && <button type="button" className={own.yes} disabled={busy} onClick={save}>Save retentions</button>}
      {!changed && !!chosen.length && <p>{chosen.length} retained for {formatCr(saved.reduce((n, p) => n + (p.price_lakh ?? 0), 0))}, {rtmLeft(rtm, saved)}.</p>}
    </div>
  );
}

/** Everyone picks the players of their own team. */
export function OwnRetentions({ squad, refresh }: { squad: Squad; refresh: () => Promise<boolean> }) {
  const { data: players, reload } = useRpc<ListedPlayer[]>("player_list", {}, `${squad.squad_count}:${squad.purse_lakh}`);
  const { run, busy, note } = useRun(async () => { reload(); await refresh(); });
  if (!players) return null;
  const mine = players.filter((p) => p.owner_id === squad.participant_id);
  return (
    <section className={game.adminBox} aria-label="Your retentions">
      <h2>Your retentions</h2>
      <p>Tap an empty place to choose a player. Keep up to 6 from {squad.franchise_code}: at most 5 capped and 2 uncapped. You can change this until the first player is up in the auction.</p>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <Retentions key={mine.map((p) => `${p.id}:${p.price_lakh}`).join()} code={squad.franchise_code} teamId={squad.participant_id} rtm={squad.rtm_cards} busy={busy} players={players} fixedPrices onSave={(ids) => void run("keep_players", { p_players: ids }, "Your retentions are saved.")} />
    </section>
  );
}

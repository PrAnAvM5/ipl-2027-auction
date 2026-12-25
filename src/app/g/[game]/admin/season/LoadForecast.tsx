"use client";
import { useMemo, useState } from "react";
import { download } from "@/lib/download";
import { type Forecast, readForecast } from "@/lib/season/forecast";
import { explainSeason } from "@/lib/season/season";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { fullTime } from "@/lib/when";
import { Twice } from "../Twice";
import styles from "../admin.module.css";
import own from "../manage.module.css";

/** Main admin only: loads the projection file. Friends see the team part, never the players. */
export function LoadForecast({ teams, initial }: { teams: string[]; initial: Forecast | null }) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const read = useMemo(() => (text.trim() ? readForecast(text, teams) : null), [text, teams]);
  const ok = read && "ok" in read ? read.ok : null;
  const change = (value: string) => { setText(value); setMessage(null); };
  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true);
    const db = supabaseBrowser();
    const { error } = await db.rpc(fn, args);
    setMessage(error ? { ok: false, text: explainSeason(error.message) } : { ok: true, text: done });
    const now = await db.rpc("forecast_view");
    if (!now.error) setSaved(now.data as Forecast | null);
    setBusy(false);
    return !error;
  };
  const save = async () => {
    if (ok && (await run("admin_load_forecast", { p: ok }, `Forecast saved: ${ok.teams.length} teams, ${ok.players.length} players.`))) setText("");
  };
  return (
    <section className={styles.block} aria-label="Forecast">
      <h1>Forecast</h1>
      <p>Everyone in this game sees the team forecast. The player numbers and injury risk stay visible to you alone.</p>
      <p><b suppressHydrationWarning>{saved ? `Loaded on ${fullTime(saved.loaded_at)}.` : "No forecast loaded."}</b>{saved && saved.trades_since > 0 && ` ${saved.trades_since} trade${saved.trades_since === 1 ? "" : "s"} since then.`}</p>
      {saved && (
        <div className={own.row}>
          <button type="button" className={own.small} onClick={() => download("IPL_2027_forecast_private.json", JSON.stringify({ teams: saved.teams, players: saved.players }, null, 2), "application/json")}>Save forecast to a file</button>
          <Twice key={String(saved.previous)} busy={busy} label={saved.previous ? "Undo the last load" : "Remove the forecast"} onSure={() => void run("admin_undo_forecast", {}, saved.previous ? "The earlier forecast is back." : "The forecast is removed.")} />
        </div>
      )}
      <label className={styles.file}>
        Choose a file
        <input type="file" accept=".json,.txt,application/json,text/plain" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) change(await f.text()); }} aria-label="Forecast file" />
      </label>
      <textarea value={text} onChange={(e) => change(e.target.value)} rows={5} spellCheck={false} aria-label="Forecast text" placeholder="Or paste the JSON here" />
      {read && "error" in read && <p className={styles.error} role="alert">{read.error}</p>}
      {message && <p className={message.ok ? styles.done : styles.error} role="status">{message.text}</p>}
      {ok && <button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : `Save the forecast (${ok.teams.length} teams, ${ok.players.length} players)`}</button>}
    </section>
  );
}

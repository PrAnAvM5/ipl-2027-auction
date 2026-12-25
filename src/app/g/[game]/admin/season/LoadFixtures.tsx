"use client";
import { useMemo, useState } from "react";
import { download } from "@/lib/download";
import { parseFixtures, writeFixtures } from "@/lib/season/fixtures";
import { explainSeason } from "@/lib/season/season";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { Twice } from "../Twice";
import styles from "../admin.module.css";
import own from "../manage.module.css";

export interface SavedFixtures {
  rows: { match_no: number; home: string; away: string; starts_at: string; venue: string | null }[];
  backup: boolean;
}

/** Paste or pick the IPL fixture list. Loading it again updates times and grounds. */
export function LoadFixtures({ initial }: { initial: SavedFixtures }) {
  const [saved, setSaved] = useState(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const { rows, problems } = useMemo(() => parseFixtures(text), [text]);
  const change = (value: string) => { setText(value); setMessage(null); };
  const run = async (fn: string, args: Record<string, unknown>, done: (data: unknown) => string) => {
    setBusy(true);
    const db = supabaseBrowser();
    const { data, error } = await db.rpc(fn, args);
    setMessage(error ? { ok: false, text: explainSeason(error.message) } : { ok: true, text: done(data) });
    const now = await db.rpc("admin_fixtures");
    if (now.data) setSaved(now.data as SavedFixtures);
    setBusy(false);
    return !error;
  };
  const save = async () => {
    if (await run("admin_load_fixtures", { p_rows: rows }, (n) => `${n} match${n === 1 ? "" : "es"} saved.`)) setText("");
  };
  return (
    <section className={styles.block} aria-label="Fixtures">
      <h1>Fixtures</h1>
      <p>One match per line: match number, date, time in India, both teams, and the ground if you like. Every game uses the same fixtures.</p>
      <p><b>{saved.rows.length ? `${saved.rows.length} coming match${saved.rows.length === 1 ? "" : "es"} saved.` : "No coming matches saved."}</b></p>
      <div className={own.row}>
        {saved.rows.length > 0 && <button type="button" className={own.small} onClick={() => download("IPL_2027_fixtures.txt", writeFixtures(saved.rows))}>Save fixtures to a file</button>}
        {saved.backup && <Twice busy={busy} label="Undo the last load" onSure={() => void run("admin_undo_fixtures", {}, () => "The earlier fixtures are back.")} />}
      </div>
      <label className={styles.file}>
        Choose a file
        <input type="file" accept=".txt,.csv,.tsv,text/plain,text/csv" aria-label="Fixtures file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) change(await f.text()); }} />
      </label>
      <textarea value={text} onChange={(e) => change(e.target.value)} rows={6} spellCheck={false} aria-label="Fixtures" placeholder={"Or paste them here\n1, 27 Mar 2027, 7:30 PM, RCB v SRH, Bengaluru"} />
      {problems.length > 0 && (
        <section className={styles.problems} aria-label="Problems">
          <h2>{problems.length} line{problems.length === 1 ? "" : "s"} to fix</h2>
          <ul>{problems.map((p) => <li key={p.line}><b>Line {p.line}</b> {p.text}</li>)}</ul>
        </section>
      )}
      {message && <p className={message.ok ? styles.done : styles.error} role="status">{message.text}</p>}
      {rows.length > 0 && !problems.length && <button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : `Save ${rows.length} match${rows.length === 1 ? "" : "es"}`}</button>}
    </section>
  );
}

"use client";
import { useMemo, useState } from "react";
import { parseFixtures } from "@/lib/season/fixtures";
import { explainSeason } from "@/lib/season/season";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "../admin.module.css";

/** Paste the IPL fixture list. Pasting it again updates times and grounds. */
export function LoadFixtures() {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const { rows, problems } = useMemo(() => parseFixtures(text), [text]);
  const save = async () => {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("admin_load_fixtures", { p_rows: rows });
    setBusy(false);
    setMessage(error ? { ok: false, text: explainSeason(error.message) } : { ok: true, text: `${data} match${data === 1 ? "" : "es"} saved.` });
    if (!error) setText("");
  };
  return (
    <>
      <h1>Load the fixtures</h1>
      <p>One match per line: match number, date, time in India, both teams, and the ground if you like. Every game uses the same fixtures. Paste the list again whenever the IPL adds matches or changes times.</p>
      <textarea value={text} onChange={(e) => { setText(e.target.value); setMessage(null); }} rows={6} spellCheck={false} aria-label="Fixtures" placeholder={"1, 27 Mar 2027, 7:30 PM, RCB v SRH, Bengaluru"} />
      {problems.length > 0 && (
        <section className={styles.problems} aria-label="Problems">
          <h2>{problems.length} line{problems.length === 1 ? "" : "s"} to fix</h2>
          <ul>{problems.map((p) => <li key={p.line}><b>Line {p.line}</b> {p.text}</li>)}</ul>
        </section>
      )}
      {message && <p className={message.ok ? styles.done : styles.error} role="status">{message.text}</p>}
      {rows.length > 0 && !problems.length && <button type="button" onClick={save} disabled={busy}>{busy ? "Saving…" : `Save ${rows.length} match${rows.length === 1 ? "" : "es"}`}</button>}
    </>
  );
}

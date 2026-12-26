"use client";
import { useState } from "react";
import { type BackupFile, type Lock, newCode, newLock, unlock, unseal } from "@/lib/backup/crypto";
import { download } from "@/lib/download";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { fullTime } from "@/lib/when";
import styles from "./settings.module.css";

interface Status { lock?: Lock; set_at?: string; last_at?: string | null }
type Note = { ok: boolean; text: string } | null;
const FAILED = "That didn’t go through. Check your connection and try again.";

/** For the person who runs the app: nightly backups that only his code opens. The code is made here and sent nowhere. */
export function Backups() {
  const { data, state, reload } = useRpc<Status>("backup_status", {});
  const [code, setCode] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const [typed, setTyped] = useState("");
  const [file, setFile] = useState<BackupFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const work = async (f: () => Promise<Note>) => { setBusy(true); setNote(null); try { setNote(await f()); } catch { setNote({ ok: false, text: FAILED }); } setBusy(false); };

  const turnOn = () => work(async () => {
    const { error } = await supabaseBrowser().rpc("owner_set_backup_lock", { p_lock: await newLock(code!) });
    if (error) return { ok: false, text: FAILED };
    setCode(null); setKept(false); reload();
    return { ok: true, text: "Backups are on. The first one is made tonight." };
  });
  const now = () => work(async () => {
    const r = await fetch("/api/backup", { method: "POST" });
    if (!r.ok) return { ok: false, text: r.status === 404 ? "Backups start working with the next release." : FAILED };
    const text = await r.text();
    download(`IPL_2027_backup_${new Date().toISOString().slice(0, 10)}.json`, text, "application/json");
    reload();
    return { ok: true, text: "Saved to your downloads. It opens only with your code." };
  });
  const check = () => work(async () => ((await unlock(data!.lock!, typed)) ? { ok: true, text: "Yes, this code opens your backups." } : { ok: false, text: "This code doesn’t open your backups." }));
  const open = () => work(async () => {
    let text: string | null;
    try { text = await unseal(file!, typed); } catch { return { ok: false, text: "This file isn’t a backup, or it is damaged." }; }
    if (text === null) return { ok: false, text: "This code doesn’t open this backup." };
    const tables = (JSON.parse(text) as { tables: Record<string, unknown[]> }).tables;
    download("IPL_2027_backup_opened.json", text, "application/json");
    return { ok: true, text: `Opened: ${tables.games.length} games, ${tables.ownerships.length} bought or kept players. The readable copy is in your downloads. Keep it private.` };
  });

  if (!data) return <p>{state === "failed" ? "Couldn’t load this. Reload the page to try again." : "Loading…"}</p>;
  if (code)
    return (
      <div className={styles.review}>
        <p>This code opens your backups. It is shown only now, and nobody can recover it. Save it in your password manager or write it down.</p>
        <output className={styles.code} aria-label="Your backup code">{code}</output>
        <button type="button" data-quiet="true" onClick={() => void navigator.clipboard.writeText(code).then(() => setNote({ ok: true, text: "Copied." }), () => setNote({ ok: false, text: "Couldn’t copy. Write it down instead." }))}>Copy the code</button>
        <label className={styles.tick}><input type="checkbox" checked={kept} onChange={(e) => setKept(e.target.checked)} />I have saved the code</label>
        {note && <p role={note.ok ? "status" : "alert"}>{note.text}</p>}
        <button type="button" disabled={!kept || busy} onClick={() => void turnOn()}>{busy ? "Turning on…" : "Turn on backups"}</button>
        <button type="button" data-quiet="true" onClick={() => { setCode(null); setKept(false); setNote(null); }}>Cancel</button>
      </div>
    );
  return (
    <div className={styles.review}>
      <p>{data.lock ? (data.last_at ? `On. Last backup: ${fullTime(data.last_at)}.` : "On. No backup made yet.") : "Off. Turn this on to get an encrypted copy of every game each night. It is free, and only you can open it."}</p>
      {note && <p role={note.ok ? "status" : "alert"}>{note.text}</p>}
      {!data.lock && <button type="button" onClick={() => { setCode(newCode()); setNote(null); }}>Set up backups</button>}
      {data.lock && (
        <>
          <button type="button" disabled={busy} onClick={() => void now()}>Download a backup now</button>
          <details>
            <summary>Check your code or open a backup</summary>
            <label>Your code<input value={typed} onChange={(e) => { setTyped(e.target.value); setNote(null); }} autoComplete="off" autoCapitalize="characters" spellCheck={false} /></label>
            <button type="button" data-quiet="true" disabled={busy || !typed.trim()} onClick={() => void check()}>Check the code</button>
            <label>Backup file<input type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; setNote(null); try { setFile(f ? (JSON.parse(await f.text()) as BackupFile) : null); } catch { setFile(null); setNote({ ok: false, text: "This file isn’t a backup." }); } }} /></label>
            <button type="button" data-quiet="true" disabled={busy || !file || !typed.trim()} onClick={() => void open()}>Open the backup</button>
            <p>Lost the code? Make a new one. Backups made so far open only with the old one.</p>
            <button type="button" data-quiet="true" onClick={() => { setCode(newCode()); setNote(null); }}>Make a new code</button>
          </details>
        </>
      )}
    </div>
  );
}

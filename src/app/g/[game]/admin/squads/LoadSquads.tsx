"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { crore } from "@/lib/money";
import { AI_INSTRUCTIONS, checkTeams, readSquads, type SquadPlayer, toLoad } from "@/lib/squads";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { explainAdmin } from "../errors";
import { saveSquads } from "../saveSquads";
import { Twice } from "../Twice";
import { useRun } from "../useAdmin";
import own from "../manage.module.css";
import styles from "../admin.module.css";

/** One box for retentions, whole squads or an auction result, as JSON or spreadsheet rows. */
export function LoadSquads({ gameId, gameName, backup, players, teams }: { gameId: number; gameName: string; backup: string | null; players: SquadPlayer[]; teams: { code: string; players: number }[] }) {
  const router = useRouter();
  const { run, busy: undoing, note } = useRun(() => router.refresh());
  const [text, setText] = useState("");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const file = useMemo(() => readSquads(text, players, teams.map((t) => t.code)), [text, players, teams]);
  const checks = checkTeams(file);
  const total = checks.reduce((n, t) => n + t.players, 0);
  const guessed = file.teams.flatMap((t) => t.players.filter((p) => p.typed));
  const ready = (file.teams.length > 0 || !!file.marquee) && !file.problems.length && checks.every((t) => !t.problem);
  const replaced = teams.filter((t) => t.players > 0 && checks.some((c) => c.code === t.code)).map((t) => t.code);

  const change = (value: string) => {
    setText(value);
    setArmed(false);
    setError(null);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(AI_INSTRUCTIONS);
      setCopied(true);
    } catch {
      setError("Couldn’t copy. Open “See the format” and copy it from there.");
    }
  };
  const save = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("admin_load_squads", { p: toLoad(file) });
    if (!error) return router.push(`/g/${gameId}#squad`);
    setBusy(false);
    setArmed(false);
    setError(explainAdmin(error.message, error.details));
  };

  return (
    <main className={styles.screen}>
      <h1>Squads</h1>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <div className={own.row}>
        <button type="button" className={own.small} onClick={async () => setError(await saveSquads(gameName))}>Save squads to a file</button>
        {backup && <Twice busy={undoing} label={backup === "clear" ? "Undo the last clear" : "Undo the last load"} onSure={() => run("admin_restore_squads", {}, "The earlier squads are back.")} />}
      </div>
      <section aria-label="Squads now">
        <h2>Squads now</h2>
        <p>{teams.some((t) => t.players) ? teams.filter((t) => t.players).map((t) => `${t.code} ${t.players}`).join(", ") : "No players yet"}. <a href={`/g/${gameId}#squad`}>See the squads</a></p>
      </section>
      <p>Paste retentions or whole squads here, for one team or all of them. JSON works, and so do rows copied from a spreadsheet.</p>
      <label className={styles.file}>
        Choose a file
        <input type="file" accept=".json,.txt,.csv,.tsv,application/json,text/plain,text/csv" aria-label="Squad file" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) change(await f.text()); }} />
      </label>
      <textarea value={text} onChange={(e) => change(e.target.value)} rows={8} spellCheck={false} aria-label="Squads" placeholder={'{ "teams": { "CSK": { "players": [\n  { "name": "Sanju Samson", "type": "retained" }\n] } } }'} />
      <details className={styles.format}>
        <summary>Let an AI make the file</summary>
        <p>Copy these instructions into any AI chat, add your list of names, and paste the answer above.</p>
        <button type="button" onClick={copy}>{copied ? "Copied" : "Copy the instructions"}</button>
        <pre tabIndex={0}>{AI_INSTRUCTIONS}</pre>
      </details>

      {file.problems.length > 0 && (
        <section className={styles.problems} aria-label="Problems">
          <h2>{file.problems.length} thing{file.problems.length === 1 ? "" : "s"} to fix</h2>
          <ul>{file.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
        </section>
      )}
      {guessed.length > 0 && (
        <section aria-label="Check these names">
          <h2>Check these names</h2>
          <ul>{guessed.map((p) => <li key={p.player.id}>{p.typed} read as <b>{p.player.name}</b></li>)}</ul>
        </section>
      )}
      {checks.length > 0 && (
        <section aria-label="Totals">
          <h2>{total} player{total === 1 ? "" : "s"} in {checks.length} team{checks.length === 1 ? "" : "s"}</h2>
          <table>
            <thead><tr><th scope="col">Team</th><th scope="col">Players</th><th scope="col">Retained</th><th scope="col">Overseas</th><th scope="col">Left</th></tr></thead>
            <tbody>
              {checks.map((t) => (
                <tr key={t.code}>
                  <th scope="row">{t.code}{t.problem && <small data-bad="true">{t.problem}</small>}</th>
                  <td>{t.players}</td><td>{t.retained}</td><td>{t.overseas}</td><td>₹{crore(t.left)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {file.marquee && <p>Also sets a marquee list of {file.marquee.length} players.</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      {ready && (
        <>
          <p>{replaced.length ? `This replaces the players ${replaced.join(", ")} ${replaced.length === 1 ? "has" : "have"} now. ` : ""}Teams that aren’t in the file stay as they are. You can undo this at the top of this page.</p>
          <button type="button" onClick={save} disabled={busy} data-armed={armed}>{busy ? "Saving…" : armed ? "Tap again to save" : "Save squads"}</button>
        </>
      )}
    </main>
  );
}

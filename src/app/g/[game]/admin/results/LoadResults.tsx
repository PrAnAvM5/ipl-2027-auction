"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { crore } from "@/lib/money";
import { type KnownPlayer, parseResults, totals } from "@/lib/results";
import styles from "../admin.module.css";

const ERRORS: Record<string, string> = {
  season_started: "Players have already been traded, so the auction result can’t be replaced any more.",
  over_purse: "A team spent more than ₹120 Cr.",
  squad_limits: "A team has too many players or too many overseas players.",
  player_twice: "A player is in the list twice.",
  admin_only: "Only admins can do this.",
};

/** Paste the main auction result, check it, save it. Nothing is stored until Save. */
export function LoadResults({ gameId, players, teams, alreadyOwned }: { gameId: number; players: KnownPlayer[]; teams: string[]; alreadyOwned: number }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { rows, problems } = useMemo(() => parseResults(text, players, teams), [text, players, teams]);
  const sums = totals(rows, teams);
  const guessed = rows.filter((r) => r.typed);
  const ready = rows.length > 0 && !problems.length && sums.every((t) => !t.problem);

  const save = async () => {
    if (!armed) return setArmed(true);
    setBusy(true);
    const { supabaseBrowser } = await import("@/lib/supabase/browser");
    const { error } = await supabaseBrowser().rpc("admin_load_results", {
      p_rows: rows.map((r) => ({ player_id: r.player.id, team: r.team, price_lakh: r.price_lakh, via: r.via })),
    });
    if (!error) return router.push(`/g/${gameId}`);
    setBusy(false);
    setArmed(false);
    setError(ERRORS[error.message] ?? "It wasn’t saved. Check your connection and try again.");
  };

  return (
    <main className={styles.screen}>
      <a href={`/g/${gameId}/admin`}>Back to managing the game</a>
      <h1>Load the auction result</h1>
      <p>Copy the rows from your spreadsheet and paste them here. One player per line, with player, team and price in crore. You can add how he was bought: retained, marquee or auction.</p>
      <textarea
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setArmed(false);
          setError(null);
        }}
        rows={8}
        spellCheck={false}
        aria-label="Auction result"
        placeholder={"Player\tTeam\tPrice\tHow\nSuryakumar Yadav\tCSK\t14.5\tMarquee"}
      />

      {problems.length > 0 && (
        <section className={styles.problems} aria-label="Problems">
          <h2>{problems.length} line{problems.length === 1 ? "" : "s"} to fix</h2>
          <ul>{problems.map((p) => <li key={p.line}><b>Line {p.line}</b> {p.text}</li>)}</ul>
        </section>
      )}
      {guessed.length > 0 && (
        <section aria-label="Check these names">
          <h2>Check these names</h2>
          <ul>{guessed.map((r) => <li key={r.line}>{r.typed} read as <b>{r.player.name}</b></li>)}</ul>
        </section>
      )}
      {rows.length > 0 && (
        <section aria-label="Totals">
          <h2>{rows.length} player{rows.length === 1 ? "" : "s"} read</h2>
          <table>
            <thead><tr><th scope="col">Team</th><th scope="col">Players</th><th scope="col">Overseas</th><th scope="col">Left</th></tr></thead>
            <tbody>
              {sums.map((t) => (
                <tr key={t.team}>
                  <th scope="row">{t.team}{(t.problem || t.short) && <small data-bad={!!t.problem}>{t.problem ?? "under 18"}</small>}</th>
                  <td>{t.players}</td><td>{t.overseas}</td><td>₹{crore(12000 - t.spent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {error && <p className={styles.error} role="alert">{error}</p>}
      {ready && (
        <>
          <p>Saving replaces {alreadyOwned ? `the ${alreadyOwned} players saved now` : "any practice auction"} and opens the season view for everyone.</p>
          <button type="button" onClick={save} disabled={busy} data-armed={armed}>
            {busy ? "Saving…" : armed ? "Tap again to save" : `Save ${rows.length} player${rows.length === 1 ? "" : "s"}`}
          </button>
        </>
      )}
    </main>
  );
}

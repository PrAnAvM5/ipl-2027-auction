"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./home.module.css";

const ERRORS: Record<string, string> = {
  wrong_word: "Type DELETE to confirm.",
  lot_in_progress: "You’re part of the sale that’s on right now. Try again when it’s over.",
};

/** Removes the sign-in and email for good. Squads stay in their games. */
export function DeleteAccount({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const out = useRef<HTMLFormElement>(null);
  return (
    <section className={styles.account} aria-label="Your account">
      <p>Signed in as {email}</p>
      <form ref={out} action="/auth/signout" method="post" hidden />
      {!open ? <button type="button" onClick={() => setOpen(true)}>Delete my account</button> : (
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (word.trim().toUpperCase() !== "DELETE") return setError(ERRORS.wrong_word);
          setBusy(true);
          const { error } = await supabaseBrowser().rpc("delete_my_account", { p_word: word });
          if (!error) return out.current?.submit();
          setBusy(false);
          setError(ERRORS[error.message] ?? "That didn’t go through. Check your connection and try again.");
        }}>
          <p><b>Delete your account?</b> You leave every game straight away, and your email and name are removed. The squads stay with their teams. This can’t be undone.</p>
          <label>Type DELETE to confirm<input value={word} autoComplete="off" autoCapitalize="characters" onChange={(e) => { setWord(e.target.value); setError(null); }} /></label>
          {error && <p role="alert">{error}</p>}
          <div>
            <button type="submit" data-danger="true" disabled={busy}>{busy ? "Deleting…" : "Delete for good"}</button>
            <button type="button" onClick={() => { setOpen(false); setWord(""); setError(null); }}>Keep it</button>
          </div>
        </form>
      )}
    </section>
  );
}

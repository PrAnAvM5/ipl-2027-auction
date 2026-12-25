"use client";
import { useState } from "react";
import styles from "./login.module.css";

export function GoogleButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function signIn() {
    setBusy(true);
    setError(null);
    // Loaded on tap, so the sign-in page stays light on slow connections.
    const { supabaseBrowser } = await import("@/lib/supabase/browser");
    const { error } = await supabaseBrowser().auth.signInWithOAuth({
      provider: "google",
      // Always ask which account: people switch, and Google would otherwise reuse the last one silently.
      options: { redirectTo: `${window.location.origin}/auth/callback`, queryParams: { prompt: "select_account" } },
    });
    if (error) {
      setError("Google sign-in isn't available right now. Try again in a minute.");
      setBusy(false);
    }
  }
  return (
    <>
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="button" className={styles.google} onClick={signIn} disabled={busy}>
        {busy ? "Opening Google…" : "Continue with Google"}
      </button>
    </>
  );
}

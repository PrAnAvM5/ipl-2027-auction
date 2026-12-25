"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { COLOURS } from "@/lib/game";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./home.module.css";

/** Only shown to the platform owner; the database checks that too. */
export function NewGame() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!open) return <button type="button" className={styles.add} onClick={() => setOpen(true)}>Create a game</button>;
  return (
    <form className={styles.new} onSubmit={async (e) => {
      e.preventDefault();
      if (!name.trim()) return setError("Give the game a name.");
      setBusy(true);
      const { data, error } = await supabaseBrowser().rpc("owner_create_game", { p_name: name, p_colour: COLOURS[Math.floor(Math.random() * COLOURS.length)] });
      if (error) {
        setBusy(false);
        return setError("The game wasn’t created. Check your connection and try again.");
      }
      router.push(`/g/${data}/admin`);
    }}>
      <label>Name<input value={name} maxLength={40} onChange={(e) => { setName(e.target.value); setError(null); }} /></label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className={styles.add} disabled={busy}>{busy ? "Creating…" : "Create"}</button>
    </form>
  );
}

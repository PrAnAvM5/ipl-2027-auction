"use client";
import { useState } from "react";
import { readForecast } from "@/lib/season/forecast";
import { explainSeason } from "@/lib/season/season";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "../admin.module.css";

/** Main admin only: loads the projection file. Friends see the team part, never the players. */
export function LoadForecast({ teams, loaded }: { teams: string[]; loaded: boolean }) {
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const pick = async (file: File | undefined) => {
    if (!file) return;
    const read = readForecast(await file.text(), teams);
    if ("error" in read) return setMessage({ ok: false, text: read.error });
    const { error } = await supabaseBrowser().rpc("admin_load_forecast", { p: read.ok });
    setMessage(error ? { ok: false, text: explainSeason(error.message) } : { ok: true, text: `Forecast saved: ${read.ok.teams.length} teams, ${read.ok.players.length} players.` });
  };
  return (
    <>
      <h1>Load the forecast</h1>
      <p>Pick the .json file from your projections zip. Everyone in this game sees the team forecast. The player numbers and injury risk stay visible to you alone.{loaded ? " A new file replaces the one saved now." : ""}</p>
      <label className={styles.file}>
        Choose file
        <input type="file" accept=".json,application/json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} aria-label="Forecast file" />
      </label>
      {message && <p className={message.ok ? styles.done : styles.error} role="status">{message.text}</p>}
    </>
  );
}

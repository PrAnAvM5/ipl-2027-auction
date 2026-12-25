"use client";
import { useState } from "react";
import { franchise } from "@/lib/franchises";
import { useRpc } from "@/lib/season/useRpc";
import type { AdminGame } from "./admin/types";
import { useRun } from "./admin/useAdmin";
import own from "./admin/manage.module.css";
import styles from "./game.module.css";

/** An admin without a team can run and chat, but needs a team to bid. One tap gives them one. */
export function TakeTeam() {
  const { data } = useRpc<AdminGame>("admin_game", {});
  const { run, busy, note } = useRun(() => {});
  const [team, setTeam] = useState("");
  const free = data?.teams.filter((t) => !t.taken) ?? [];
  if (!free.length) return null;
  return (
    <section className={styles.take} aria-label="Pick your team">
      <p>You don’t have a team in this game, so you can’t bid. Pick one if you’re playing.</p>
      {note && <p role="alert">{note.text}</p>}
      <div className={own.row}>
        <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="Your team">
          <option value="">Choose a team</option>
          {free.map((t) => <option key={t.participant_id} value={t.participant_id}>{franchise(t.code)?.name}</option>)}
        </select>
        <button type="button" className={own.yes} disabled={busy || !team} onClick={async () => { if (await run("admin_take_team", { p_participant: team })) window.location.reload(); }}>Play as this team</button>
      </div>
    </section>
  );
}

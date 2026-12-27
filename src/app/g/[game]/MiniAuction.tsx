"use client";
import { useState } from "react";
import type { RoomState } from "@/lib/room/types";
import { fullTime } from "@/lib/when";
import admin from "./admin/admin.module.css";
import own from "./admin/manage.module.css";
import { useRun } from "./admin/useAdmin";
import styles from "./game.module.css";
import room from "./room.module.css";
import trades from "./trades.module.css";

const INDIA = "Asia/Kolkata";

/** Coming soon: when it is planned and who will be in it. The auction itself isn't built yet. */
export function MiniAuction({ mini, now, isAdmin, refresh }: { mini: NonNullable<RoomState["mini"]>; now: number; isAdmin: boolean; refresh: () => Promise<boolean> }) {
  const { run, busy, note } = useRun(refresh);
  const [editing, setEditing] = useState(false);
  const [at, setAt] = useState("");
  const planned = mini.at && Date.parse(mini.at) > now ? mini.at : null;
  return (
    <section className={room.panel} aria-label="Mini Auction">
      <h2 className={styles.title}>Mini Auction</h2>
      <ul className={styles.rooms}><li><b>{planned ? `${fullTime(planned, INDIA)}, India time` : "About halfway through the IPL"}</b><span>Coming soon</span></li></ul>
      <p className={room.hint}>Only for unsold players, also those of teams that are out. <a href="#players">{mini.unsold} now</a></p>
      {note && <p className={note.ok ? admin.done : admin.error} role="status">{note.text}</p>}
      {isAdmin && !editing && (
        <div className={own.row}>
          <button type="button" className={own.small} onClick={() => setEditing(true)}>{planned ? "Change the date" : "Set the date"}</button>
          {planned && <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_set_mini", { p_at: null }, "The date is gone.")}>Remove the date</button>}
        </div>
      )}
      {isAdmin && editing && (
        <form className={trades.form} aria-label="Mini Auction date" onSubmit={async (e) => {
          e.preventDefault();
          if (at && (await run("admin_set_mini", { p_at: `${at}:00+05:30` }, "Saved. Everyone sees this date."))) setEditing(false);
        }}>
          <label>Date and time in India<input type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} /></label>
          <div className={own.row}>
            <button type="submit" className={own.yes} disabled={busy}>Save the date</button>
            <button type="button" className={own.small} onClick={() => setEditing(false)}>Close</button>
          </div>
        </form>
      )}
    </section>
  );
}

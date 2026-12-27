"use client";
import { useEffect, useState } from "react";
import { undoLabel } from "@/lib/room/bidding";
import type { Lot, RoomState } from "@/lib/room/types";
import { inRtm } from "@/lib/room/rtm";
import { useAction } from "@/lib/room/useAction";
import styles from "./room.module.css";

/** Start, pause, timer, undo and sold. Shown to admins only; the database checks that too. */
export function HostBar({ state, applyResult, refresh }: {
  state: RoomState;
  applyResult: (lot: Lot) => void;
  refresh: () => Promise<boolean>;
}) {
  const { run, busy, error } = useAction(applyResult, refresh);
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(null), 3000);
    return () => clearTimeout(t);
  }, [armed]);

  const { lot, undo, next } = state;
  const running = !!lot && !["queued", "sold", "unsold"].includes(lot.status);

  /** Sold and Undo need a second tap. If something changes in between, the first tap no longer counts. */
  const twice = (key: string, action: () => void) => {
    if (armed !== key) return setArmed(key);
    setArmed(null);
    action();
  };
  const soldKey = `sold:${lot?.id}:${lot?.current_lakh}`;
  const rtmKey = `rtm:${lot?.id}`;
  const undoKey = `undo:${undo?.event_id}`;

  return (
    <section className={styles.host} aria-label="Host controls">
      {error && <p className={styles.problem} role="alert">{error}</p>}
      {!running && (
        <button type="button" className={styles.start} disabled={busy || !next.length} onClick={() => run("host_start_lot", { p_lot_id: next[0].lot_id })}>
          {next.length ? `Start ${next[0].name}` : "Nobody left in this part"}
        </button>
      )}
      <div className={styles.hostRow}>
        {running && lot.status !== "paused" && (
          <button type="button" disabled={busy} onClick={() => run("host_pause")}>Pause</button>
        )}
        {running && lot.status === "paused" && (
          <button type="button" className={styles.strong} disabled={busy} onClick={() => run("host_resume")}>Resume</button>
        )}
        <select
          aria-label="Timer"
          disabled={busy}
          value={state.default_timer}
          onChange={(e) => run("host_set_timer", { p_seconds: Number(e.target.value) })}
        >
          <option value={10}>10s</option>
          <option value={20}>20s</option>
          <option value={30}>30s</option>
          <option value={60}>1 min</option>
        </select>
        {undo && (
          <button type="button" disabled={busy} data-armed={armed === undoKey} onClick={() => twice(undoKey, () => run("admin_undo_last", { p_event_id: undo.event_id }))}>
            {armed === undoKey ? "Confirm" : undoLabel(undo.kind)}
          </button>
        )}
        {running && inRtm(lot) && (
          <button type="button" className={styles.strong} disabled={busy} data-armed={armed === rtmKey} onClick={() => twice(rtmKey, () => run("admin_cancel_rtm"))}>
            {armed === rtmKey ? "Confirm" : "Cancel RTM"}
          </button>
        )}
        {lot?.status === "live" && (
          <button type="button" className={styles.strong} disabled={busy} data-armed={armed === soldKey} onClick={() => twice(soldKey, () => run("host_hammer", { p_lot_id: lot.id }))}>
            {armed === soldKey ? "Confirm" : lot.leader_id ? "Sold" : "Unsold"}
          </button>
        )}
      </div>
    </section>
  );
}

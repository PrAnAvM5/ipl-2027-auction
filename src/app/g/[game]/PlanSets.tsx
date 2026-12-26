"use client";
import { useState } from "react";
import type { RoomState, SetsView } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import { useRun } from "./admin/useAdmin";
import admin from "./admin/admin.module.css";
import own from "./admin/manage.module.css";
import styles from "./game.module.css";

/** Set up the main auction: how many sets, and the time per player. Closed once the first player is up. */
export function PlanSets({ state, refresh, onShow }: { state: RoomState; refresh: () => Promise<boolean>; onShow: () => void }) {
  const { data, reload } = useRpc<SetsView>("sets_view", {}, `${state.sets}:${state.phase}`);
  const { run, busy, note } = useRun(async () => { reload(); await refresh(); });
  const [picked, setPicked] = useState<number | null>(null);
  if (!data?.can_plan || !data.pool) return null;
  const now = data.sets.filter((s) => s.room === "main").length;
  const n = picked ?? (now || 5);
  return (
    <section className={styles.adminBox} aria-label="Main auction sets">
      <h2>Main auction sets</h2>
      <p>{data.pool} players: everyone outside the marquee list and the squads. They are dealt out at random, about {Math.round(data.pool / n)} in each set. You can change this until the first player is up.</p>
      {note && <p className={note.ok ? admin.done : admin.error} role="status">{note.text}</p>}
      <div className={styles.plan}>
        <label>Sets
          <select value={n} onChange={(e) => setPicked(Number(e.target.value))}>{Array.from({ length: Math.min(20, data.pool) }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select>
        </label>
        <label>Time per player
          <select value={state.default_timer} disabled={busy} onChange={(e) => void run("host_set_timer", { p_seconds: Number(e.target.value) })}>
            {[10, 20, 30, 60].map((s) => <option key={s} value={s}>{s === 60 ? "1 minute" : `${s} seconds`}</option>)}
          </select>
        </label>
      </div>
      <div className={own.row}>
        <button type="button" className={now === n ? own.small : own.yes} disabled={busy} onClick={() => void run("admin_make_sets", { p_sets: n }, n === 1 ? "The set is ready. Everyone can see it now." : `${n} sets are ready. Everyone can see them now.`)}>{!now ? "Make the sets" : now === n ? "Shuffle again" : `Make ${n} set${n === 1 ? "" : "s"}`}</button>
        {now > 0 && <button type="button" className={own.small} onClick={onShow}>See the sets</button>}
      </div>
    </section>
  );
}

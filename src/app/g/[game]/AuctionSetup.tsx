"use client";
import { useState } from "react";
import { hasStarted, leftIn } from "@/lib/room/sets";
import type { AuctionRoom, RoomState, SetsView } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import { Twice } from "./admin/Twice";
import { useRun } from "./admin/useAdmin";
import admin from "./admin/admin.module.css";
import own from "./admin/manage.module.css";
import styles from "./game.module.css";

interface Props { state: RoomState; gameId: number; refresh: () => Promise<boolean>; onShow: () => void }

function useSetup({ state, refresh }: Pick<Props, "state" | "refresh">) {
  const { data, reload } = useRpc<SetsView>("sets_view", {}, `${state.sets}:${state.phase}:${state.open_room}:${state.lot?.id}:${state.lot?.status}`);
  const run = useRun(async () => { reload(); await refresh(); });
  const sets = data?.sets ?? [];
  const open = (r: AuctionRoom) => void run.run("admin_open_room", { p_room: r });
  return {
    ...run, data, open, marquee: leftIn(sets, "marquee"),
    // Opening deals the main sets if nobody made them yet.
    main: leftIn(sets, "main") || (data?.can_plan && !sets.some((s) => s.room === "main") ? data.pool : 0), begun: { marquee: hasStarted(sets, "marquee"), main: hasStarted(sets, "main") },
  };
}
type Setup = ReturnType<typeof useSetup>;
const players = (n: number) => `${n} player${n === 1 ? "" : "s"}`;

/** The whole auction on one page: the marquee set, the main sets behind it, and one button to start. */
export function AuctionSetup({ state, gameId, refresh, onShow }: Props) {
  const x = useSetup({ state, refresh });
  if (!x.data) return null;
  const { marquee, main, begun, busy, note, open } = x;
  return (
    <section className={styles.adminBox} aria-label="Auction setup">
      <h2>Auction setup</h2>
      {note && <p className={note.ok ? admin.done : admin.error} role="status">{note.text}</p>}
      <ul className={styles.setup}>
        <li><span><b>Retentions</b><small>{x.data.retained ? `${players(x.data.retained)}, left out of every set` : "None yet"}</small></span>{!x.data.begun && <a href={`/g/${gameId}/admin`}>Change</a>}</li>
        <li><span><b>Marquee set</b><small>{begun.marquee ? (marquee ? `${marquee} still to come` : "Finished") : `${players(marquee)}, played first`}</small></span>{!x.data.begun && <a href={`/g/${gameId}/admin/settings#marquee`}>Edit list</a>}</li>
        <MainSets x={x} />
        <li><label htmlFor="seconds"><b>Time per player</b></label><Seconds state={state} x={x} /></li>
      </ul>
      <button type="button" className={own.small} onClick={onShow}>See everyone in the sets</button>
      {marquee > 0 && <button type="button" className={own.yes} disabled={busy} onClick={() => open("marquee")}>{begun.marquee ? "Continue the marquee set" : "Start with the marquee set"}</button>}
      {main > 0 && (marquee > 0
        ? <Twice busy={busy} label={begun.main ? "Continue the main sets" : "Go straight to Set 1"} sure={`Leave ${players(marquee)} for later? Tap again`} onSure={() => open("main")} />
        : <button type="button" className={own.yes} disabled={busy} onClick={() => open("main")}>{begun.main ? "Continue the main sets" : "Start Set 1"}</button>)}
      {x.data.begun && <Finish x={x} />}
    </section>
  );
}

/** Ends the auction and opens the trades. Players still waiting count as unsold. */
function Finish({ x, plain }: { x: Setup; plain?: boolean }) {
  const left = x.marquee + x.main;
  const go = () => void x.run("admin_finish_auction", {}, "The auction is finished. Trades are open.");
  if (plain && !left) return <button type="button" className={own.yes} disabled={x.busy} onClick={go}>Finish the auction</button>;
  return <Twice busy={x.busy} label="Finish the auction" sure={left ? `${players(left)} go unsold. Tap again` : "Tap again to finish"} onSure={go} />;
}

/** While the auction runs: on to the main sets when the marquee set is done, and back if some were left. */
export function NextStep({ state, refresh }: Pick<Props, "state" | "refresh">) {
  const x = useSetup({ state, refresh });
  const up = !!state.lot && !["queued", "sold", "unsold"].includes(state.lot.status);
  if (!x.data) return null;
  // A game left like this, or opened again by mistake, needs a way out that nobody has to look for.
  if (state.lot?.status === "paused") return (
    <section className={styles.step} aria-label="Next step">
      {x.note && !x.note.ok && <p className={admin.error} role="alert">{x.note.text}</p>}
      <p>The auction is paused with {state.player?.name} up. Resume it, or finish it to open the trades.</p>
      <Twice busy={x.busy} label="Finish the auction" sure={`${state.player?.name} and everyone still waiting go unsold. Tap again`} onSure={() => void x.run("admin_finish_auction", {}, "The auction is finished. Trades are open.")} />
    </section>
  );
  if (up) return null;
  const { marquee, main, begun, busy, note, open } = x;
  const problem = note && !note.ok && <p className={admin.error} role="alert">{note.text}</p>;
  if (state.open_room === "marquee" && main > 0) {
    if (!marquee) return <section className={styles.step} aria-label="Next step">{problem}<p>The marquee set is finished.</p><button type="button" className={own.yes} disabled={busy} onClick={() => open("main")}>{begun.main ? "Continue the main sets" : "Start Set 1"}</button></section>;
    return begun.marquee && <section className={styles.step} aria-label="Next step">{problem}<Twice busy={busy} label="Done with the marquee set? Go to Set 1" sure={`Leave ${players(marquee)} for later? Tap again`} onSure={() => open("main")} /></section>;
  }
  if (!marquee && !main) return <section className={styles.step} aria-label="Next step">{problem}<p>Everyone has been up. Unsold players can come back first, under Auction options. Finishing opens the trades.</p><Finish x={x} plain /></section>;
  if (state.open_room === "main" && marquee > 0) return <section className={styles.step} aria-label="Next step">{problem}<Twice busy={busy} label={`Back to the marquee set, ${marquee} to come`} onSure={() => open("marquee")} /></section>;
  return null;
}

/** The main sets, changeable until Set 1 starts, also while the marquee set is being played. */
export function MainSetsNow({ state, refresh }: Pick<Props, "state" | "refresh">) {
  const x = useSetup({ state, refresh });
  if (!x.data?.can_plan) return null;
  return <>{x.note && <p className={x.note.ok ? admin.done : admin.error} role="status">{x.note.text}</p>}<ul className={styles.setup}><MainSets x={x} /></ul></>;
}

function MainSets({ x }: { x: Setup }) {
  const [picked, setPicked] = useState<number | null>(null);
  const { data, main, begun, run, busy } = x;
  if (!data) return null;
  const now = data.sets.filter((s) => s.room === "main").length;
  const n = picked ?? (now || Math.min(5, data.pool));
  if (!data.can_plan) return <li><span><b>Main sets</b><small>{main ? `${main} still to come` : begun.main ? "Finished" : "Nobody left for these"}</small></span></li>;
  return (
    <li className={styles.mainSets}>
      <span><b>Main sets</b><small>{players(data.pool)}, dealt at random, about {Math.round(data.pool / n)} in each</small></span>
      <div>
        <select aria-label="Number of main sets" value={n} onChange={(e) => setPicked(Number(e.target.value))}>{Array.from({ length: Math.min(20, data.pool) }, (_, i) => <option key={i} value={i + 1}>{i + 1} set{i ? "s" : ""}</option>)}</select>
        <button type="button" className={now === n ? own.small : own.yes} disabled={busy} onClick={() => void run("admin_make_sets", { p_sets: n }, `${n} main set${n === 1 ? " is" : "s are"} ready, freshly shuffled.`)}>{now === n ? "Shuffle" : `Make ${n}`}</button>
      </div>
    </li>
  );
}

function Seconds({ state, x }: { state: RoomState; x: Setup }) {
  return (
    <select id="seconds" value={state.default_timer} disabled={x.busy} onChange={(e) => void x.run("host_set_timer", { p_seconds: Number(e.target.value) })}>
      {[10, 20, 30, 60].map((s) => <option key={s} value={s}>{s === 60 ? "1 minute" : `${s} seconds`}</option>)}
    </select>
  );
}

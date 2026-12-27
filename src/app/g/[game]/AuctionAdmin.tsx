"use client";
import { useState } from "react";
import type { AuctionRoom, RoomState } from "@/lib/room/types";
import { saveSquads } from "./admin/saveSquads";
import { Twice } from "./admin/Twice";
import { useRun } from "./admin/useAdmin";
import { MainSetsNow } from "./AuctionSetup";
import admin from "./admin/admin.module.css";
import own from "./admin/manage.module.css";
import styles from "./game.module.css";

const NAME = { marquee: "marquee set", main: "main sets" } as const;

/** Stopping, saving and clearing. Starting is in AuctionSetup, unless the season is already on. */
export function AuctionAdmin({ state, gameId, gameName, refresh }: { state: RoomState; gameId: number; gameName: string; refresh: () => Promise<boolean> }) {
  const { run, busy, note, setNote } = useRun(refresh);
  const [clearing, setClearing] = useState(false);
  const [word, setWord] = useState("");
  const [cleared, setCleared] = useState(false);
  const room = state.open_room;
  const up = !!state.lot && !["queued", "sold", "unsold"].includes(state.lot.status);
  const bought = state.squads.some((s) => s.squad_count > 0);
  const open = (r: AuctionRoom) => {
    const x = state.rooms[r];
    if (x && !x.left && x.total) return null;
    // Opening a room closes the trades, so a game that is past its auction asks twice.
    return <Twice key={r} busy={busy} label={`Open the ${NAME[r]}`} sure="Auction again? This closes trades. Tap again" onSure={() => void run("admin_open_room", { p_room: r })} />;
  };
  const tools = (
    <>
      <div className={own.row}>
        {room && !up && <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_open_room", { p_room: null })}>Stop for now</button>}
        {room && <Twice busy={busy} label="Finish the auction" sure={`${up ? `${state.player?.name} and everyone` : "Players"} still waiting go unsold. Tap again`} onSure={() => void run("admin_finish_auction", {}, "The auction is finished. Trades are open.")} />}
        {room && !up && <button type="button" className={own.small} disabled={busy} onClick={() => run("admin_add_unsold_set", {}, "Unsold players are at the end of the queue.")}>Bring back unsold players</button>}
        <button type="button" className={own.small} onClick={async () => { const e = await saveSquads(gameName); setNote(e ? { ok: false, text: e } : { ok: true, text: "Saved to your downloads. Load squads can read this file." }); }}>Save squads to a file</button>
        {!clearing && <button type="button" className={own.small} onClick={() => { setClearing(true); setNote(null); }}>Clear the auction</button>}
      </div>
      {clearing && (
        <form className={styles.clear} aria-label="Clear the auction" onSubmit={async (e) => {
          e.preventDefault();
          if (word.trim().toUpperCase() !== "YES") return setNote({ ok: false, text: "Type YES to clear the auction." });
          if (await run("admin_clear_auction", { p_word: word }, "The auction is cleared. Retentions are still there.")) {
            setClearing(false);
            setWord("");
            setCleared(true);
          }
        }}>
          <p><b>Clear the auction?</b> Everything bought goes and the money comes back. Retentions stay, and the sets are dealt again.</p>
          <label>Type YES to confirm<input value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" autoCapitalize="characters" /></label>
          <div className={own.row}>
            <button type="submit" className={styles.danger} disabled={busy}>Clear the auction</button>
            <button type="button" className={own.small} onClick={() => { setClearing(false); setWord(""); }}>Keep it</button>
          </div>
        </form>
      )}
      {cleared && <Twice busy={busy} label="Undo the clear" onSure={async () => { if (await run("admin_restore_squads", {}, "The squads are back.")) setCleared(false); }} />}
    </>
  );
  const message = note && <p className={note.ok ? admin.done : admin.error} role="status">{note.text}</p>;
  if (room)
    return (
      <section id="auction-options" className={styles.tools} aria-label="Auction options">
        <h2>Auction options</h2>
        <div>{message}<MainSetsNow state={state} refresh={refresh} />{tools}</div>
      </section>
    );
  return (
    <section className={styles.adminBox} aria-label="Run the auction">
      {message}
      {state.phase === "season" && open("marquee")}
      {state.phase === "season" && open("main")}
      {!bought && <p>Have the retentions in a file? <a href={`/g/${gameId}/admin/squads`}>Load squads</a></p>}
      {tools}
    </section>
  );
}

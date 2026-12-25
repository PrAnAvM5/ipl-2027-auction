"use client";
import { useState } from "react";
import { Twice } from "./admin/Twice";
import { useRun } from "./admin/useAdmin";
import styles from "./game.module.css";

/** Asks an admin to let you go. Until they answer you keep your team and can change your mind. */
export function LeaveGame({ name, team, leaving }: { name: string; team: string; leaving: boolean }) {
  const [asked, setAsked] = useState(leaving);
  const { run, busy, note } = useRun(() => {});
  const ask = async (leave: boolean) => { if (await run("ask_to_leave", { p_leave: leave })) setAsked(leave); };
  return (
    <section className={styles.leave} aria-label="Leave this game">
      <p>{asked ? `You asked to leave ${name}. You keep ${team} until an admin says yes.` : `Leaving gives up ${team}. Its players stay with the team, and an admin has to say yes first.`}</p>
      {note && <p role="alert">{note.text}</p>}
      <Twice key={String(asked)} busy={busy} label={asked ? "Stay in the game" : "Leave this game"} sure={asked ? "Tap again to stay" : "Tap again to ask"} onSure={() => ask(!asked)} />
    </section>
  );
}

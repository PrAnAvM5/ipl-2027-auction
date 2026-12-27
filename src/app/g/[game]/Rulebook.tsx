"use client";
import { parseRulebook } from "@/lib/rulebook";
import { useRpc } from "@/lib/season/useRpc";
import room from "./room.module.css";
import styles from "./game.module.css";

export function Rulebook({ gameId, isAdmin }: { gameId: number; isAdmin: boolean }) {
  const { data, state } = useRpc<string>("rulebook", {}, null, 60_000);
  return (
    <section className={room.panel} aria-label="Rulebook">
      <h2 className={styles.page}>Rulebook</h2>
      {data === null && <p className={room.hint}>{state === "failed" ? "Couldn’t load the rules. Reload the page to try again." : "Loading…"}</p>}
      {data === "" && <p className={room.hint}>No rules written yet.</p>}
      {data && (
        <div className={styles.rules}>
          {parseRulebook(data).map((b, i) =>
            b.kind === "list" ? <ul key={i}>{b.items.map((x, k) => <li key={k}>{x}</li>)}</ul> : b.kind === "heading" ? <h3 key={i}>{b.text}</h3> : <p key={i}>{b.text}</p>,
          )}
        </div>
      )}
      {isAdmin && <p className={room.hint}><a href={`/g/${gameId}/admin/settings`}>Edit the rulebook</a></p>}
    </section>
  );
}

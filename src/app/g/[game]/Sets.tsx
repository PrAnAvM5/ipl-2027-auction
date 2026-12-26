"use client";
import { type ReactNode, useState } from "react";
import { crore } from "@/lib/money";
import { currentSet, setSummary } from "@/lib/room/sets";
import type { AuctionRoom, SetPlayer, SetsView } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import { Sheet } from "./Sheet";
import type { TeamOf } from "./Table";
import styles from "./room.module.css";

/** Every set in the order it is played, with what happened to each player so far. */
export function Sets({ room, news, team, live, onClose }: { room: AuctionRoom | null; news: string; team: TeamOf; live: ReactNode; onClose: () => void }) {
  const { data, state } = useRpc<SetsView>("sets_view", {}, news);
  const [picked, setPicked] = useState<number | null>(null);
  const sets = data?.sets ?? [];
  const at = Math.min(picked ?? currentSet(sets, room), Math.max(0, sets.length - 1));
  const set = sets[at];
  return (
    <Sheet title="Sets" hint={set ? `${set.name}: ${setSummary(set)}` : undefined} live={live} onClose={onClose}>
      {sets.length > 0 && (
        <nav className={styles.chatTabs} aria-label="Sets">
          {sets.map((s, i) => <button key={`${s.room}${s.id}`} type="button" aria-pressed={i === at} onClick={() => setPicked(i)}>{s.name === "Marquee set" ? "Marquee" : s.name}</button>)}
        </nav>
      )}
      <div className={styles.sheet} tabIndex={0} role="region" aria-label={set?.name ?? "Sets"}>
        {!data && <p className={styles.hint}>{state === "failed" ? "Couldn’t load the sets. Close this and try again." : "Loading…"}</p>}
        {data?.can_plan && !sets.some((s) => s.room === "main") && <p className={styles.hint}>The main auction’s sets aren’t made yet. They show up here as soon as an admin makes them.</p>}
        {data && !data.can_plan && !sets.length && <p className={styles.hint}>This auction wasn’t held in the app, so there are no sets.</p>}
        {set && (
          <ol className={styles.players}>
            {set.players.map((p) => (
              <li key={p.id}>
                <span>
                  <b>{p.name}</b>
                  <small>{[p.role, p.is_overseas && "overseas", !p.is_capped && "uncapped"].filter(Boolean).join(", ")}</small>
                </span>
                <Outcome p={p} team={team} />
              </li>
            ))}
          </ol>
        )}
      </div>
    </Sheet>
  );
}

function Outcome({ p, team }: { p: SetPlayer; team: TeamOf }) {
  if (p.status === "queued") return <span className={styles.outcome}><b>Base ₹{crore(p.base_lakh)}</b></span>;
  if (p.status === "unsold") return <span className={styles.outcome}><b>Unsold</b></span>;
  if (p.status !== "sold") return <span className={styles.outcome}><b data-live="true">On now</b></span>;
  const t = team(p.sold_to);
  return <span className={styles.outcome}><b><i style={{ background: t?.colour }} aria-hidden="true" />{t?.code} ₹{crore(p.sold_lakh ?? 0)}</b></span>;
}

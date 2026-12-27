"use client";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Face } from "@/components/Sticker";
import { crore } from "@/lib/money";
import { currentSet, setSummary } from "@/lib/room/sets";
import type { AuctionRoom, Lot, SetPlayer, SetsView } from "@/lib/room/types";
import { useRpc } from "@/lib/season/useRpc";
import { Sheet } from "./Sheet";
import type { TeamOf } from "./Table";
import styles from "./room.module.css";

/** Every player in the order he comes up, set by set, with what happened to him. Follows the auction until you scroll. */
export function Sets({ room, lot, news, team, live, onClose }: { room: AuctionRoom | null; lot: Lot | null; news: string; team: TeamOf; live: ReactNode; onClose: () => void }) {
  const { data, state } = useRpc<SetsView>("sets_view", {}, news);
  const sets = data?.sets ?? [];
  const now = currentSet(sets, room);
  const next = sets[now]?.players.find((p) => p.status === "queued")?.id;
  const list = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  const [at, setAt] = useState(0);

  /** Which set is at the top of the list. */
  const look = useCallback(() => {
    const el = list.current!;
    const passed = [...el.querySelectorAll<HTMLElement>("section")].filter((h) => h.offsetTop <= el.scrollTop + 24);
    setAt(Math.max(0, passed.length - 1));
  }, []);
  // Keep the player who is up in view, unless you are looking around yourself.
  const key = `${sets.length}:${lot?.id}:${lot?.status}:${next}`;
  useEffect(() => {
    const el = list.current;
    if (!el || touched.current) return;
    const row = el.querySelector<HTMLElement>("[data-now]") ?? el.querySelector<HTMLElement>("[data-next]");
    if (row) el.scrollTop = Math.max(0, row.offsetTop - el.clientHeight / 3);
  }, [key]);

  return (
    <Sheet title="Sets" hint={sets.length ? "In playing order, live" : undefined} live={live} onClose={onClose}>
      {sets.length > 1 && (
        <nav className={styles.chatTabs} aria-label="Sets">
          {sets.map((s, i) => (
            <button key={`${s.room}${s.id}`} type="button" aria-pressed={i === at} onClick={() => {
              touched.current = true;
              list.current!.scrollTop = list.current!.querySelectorAll<HTMLElement>("section")[i].offsetTop;
            }}>{s.name === "Marquee set" ? "Marquee" : s.name}</button>
          ))}
        </nav>
      )}
      <div ref={list} className={styles.sheet} tabIndex={0} role="region" aria-label="Players by set" onScroll={look} onPointerDown={() => (touched.current = true)} onWheel={() => (touched.current = true)} onKeyDown={() => (touched.current = true)}>
        {!data && <p className={styles.hint}>{state === "failed" ? "Couldn’t load the sets. Close this and try again." : "Loading…"}</p>}
        {data && !sets.length && <p className={styles.hint}>{data.can_plan ? "The sets show up here as soon as an admin makes them." : "This auction wasn’t held in the app, so there are no sets."}</p>}
        {sets.map((s) => (
          <section key={`${s.room}${s.id}`} aria-label={s.name}>
            <h3 className={styles.setHead}>{s.name}<small>{setSummary(s)}</small></h3>
            <ol className={styles.setList}>
              {s.players.map((p) => <Row key={p.id} p={p} next={p.id === next} lot={lot} team={team} />)}
            </ol>
          </section>
        ))}
      </div>
    </Sheet>
  );
}

function Row({ p, next, lot, team }: { p: SetPlayer; next: boolean; lot: Lot | null; team: TeamOf }) {
  const up = !["queued", "sold", "unsold"].includes(p.status);
  const buyer = team(p.sold_to);
  const leader = up && lot?.player_id === p.id ? team(lot.leader_id) : null;
  return (
    <li data-now={up || undefined} data-next={next || undefined} data-off={p.status === "unsold" || undefined}>
      <i className={styles.head2}><Face name={p.name} role={p.role} /></i>
      <span>
        <b>{p.name}</b>
        <small>{[p.role, p.is_overseas && "overseas", !p.is_capped && "uncapped"].filter(Boolean).join(", ")}</small>
      </span>
      {p.status === "sold" ? <em><i style={{ background: buyer?.colour }} aria-hidden="true" />{buyer?.code} ₹{crore(p.sold_lakh ?? 0)}</em>
        : p.status === "unsold" ? <em>Unsold</em>
        : up ? <em>On now{leader ? <small>{leader.code} ₹{crore(lot!.current_lakh!)}</small> : <small>Base ₹{crore(p.base_lakh)}</small>}</em>
        : <em>{next ? <>Next<small>Base ₹{crore(p.base_lakh)}</small></> : `Base ₹${crore(p.base_lakh)}`}</em>}
    </li>
  );
}

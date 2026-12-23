"use client";
import { crore, formatCr } from "@/lib/money";
import { textOn } from "@/lib/room/state";
import { isRtm, RTM_SECONDS } from "@/lib/room/rtm";
import type { RoomState, Squad } from "@/lib/room/types";
import type { TeamOf } from "./Table";
import styles from "./room.module.css";

/** The room itself: who is up, the price, the countdown, and who comes next. */
export function LiveAuction({ state, seconds, myId, team }: { state: RoomState; seconds: number | null; myId: string | null; team: TeamOf }) {
  const { lot, player } = state;
  const mine = state.squads.find((s) => s.participant_id === myId);
  const you = (id: string | null) => (id && id === myId ? " (you)" : "");
  return (
    <>
      {!lot || !player || lot.status === "queued" ? (
        <section className={styles.lot} aria-label="Player on the block">
          <div className={styles.empty}>
            <h2>{lot || state.next.length ? "Waiting for the host" : "No players left in this room"}</h2>
            <p>
              {lot || state.next.length
                ? "The first player appears here the moment the host starts. Keep this page open."
                : "Everyone in this room has been up. The admin can close it or bring unsold players back."}
            </p>
          </div>
        </section>
      ) : (
        <section className={styles.lot} aria-label="Player on the block" data-testid="lot" data-status={lot.status}>
          {lot.status === "sold" && <SoldBanner team={team(lot.sold_to)} you={you(lot.sold_to)} />}
          {lot.status === "unsold" && (
            <div className={styles.banner} style={{ background: "var(--surface-2)" }}>
              <strong>Unsold</strong>
              <span>Unsold players can return in the accelerated round.</span>
            </div>
          )}
          {lot.status !== "sold" && lot.status !== "unsold" && <Ticks total={isRtm(lot) ? RTM_SECONDS : lot.timer_seconds} left={seconds} />}

          <div className={styles.player}>
            <div className={styles.initials} aria-hidden="true">{initials(player.name)}</div>
            <div className={styles.who}>
              <h2 data-testid="player">{player.name}</h2>
              <p>
                {player.role}, {player.nationality}
              </p>
            </div>
            {lot.status !== "sold" && lot.status !== "unsold" && (
              <div className={styles.secs} role="timer" aria-label="Seconds left">
                <strong data-testid="seconds">{seconds ?? "–"}</strong>
                <span>{lot.status === "paused" ? "paused" : "sec"}</span>
              </div>
            )}
          </div>
          <div className={styles.tags}>
            <span>Base {formatCr(lot.base_lakh)}</span>
            <span>{player.is_capped ? "Capped" : "Uncapped"}</span>
            {player.is_overseas && <span>Overseas</span>}
            <span>IPL: {player.ipl_team}</span>
          </div>

          {lot.status !== "unsold" && (
            <div className={styles.price} aria-live="polite" aria-atomic="true">
              <div>
                <span className={styles.label}>
                  {lot.status === "sold" ? "Sold for" : lot.leader_id ? "Highest bid" : "No bids yet"}
                </span>
                <span className={styles.team} data-testid="leader">
                  {lot.leader_id ? (
                    <>
                      <i className={styles.chip} style={{ background: team(lot.leader_id)?.colour }} aria-hidden="true" />
                      {team(lot.leader_id)?.name}
                      {you(lot.leader_id)}
                    </>
                  ) : (
                    "Opens at the base price"
                  )}
                </span>
              </div>
              <span className={styles.amount} data-testid="price">
                ₹{crore(lot.sold_lakh ?? lot.current_lakh ?? lot.base_lakh)}
                <small> Cr</small>
              </span>
            </div>
          )}
          {state.bids.length > 1 && lot.status !== "sold" && (
            <ul className={styles.history} aria-label="Earlier bids">
              {state.bids.slice(1).map((b) => (
                <li key={b.id}>
                  <span>
                    {team(b.participant_id)?.code}
                    {you(b.participant_id)}
                  </span>
                  <i aria-hidden="true" />
                  <span>₹{crore(b.amount_lakh)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {mine && <SquadStrip squad={mine} max={state.limits.max_squad} />}

      {state.next.length > 0 && (
        <section className={styles.next} aria-label="Up next">
          <span className={styles.label}>Up next</span>
          <ul>
            {state.next.map((n) => (
              <li key={n.lot_id}>
                <b>{n.name}</b>
                {n.role}
                {n.is_overseas ? ", overseas" : ""}, {formatCr(n.base_lakh)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function initials(name: string) {
  const parts = name.split(/\s+/);
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

function SoldBanner({ team, you }: { team: { name: string; colour: string } | null; you: string }) {
  if (!team) return null;
  return (
    <div className={styles.banner} style={{ background: team.colour, color: textOn(team.colour) }} data-testid="sold">
      <span>Sold to</span>
      <strong>
        {team.name}
        {you}
      </strong>
    </div>
  );
}

/** One tick per second of the lot's timer; they go out as time passes. */
function Ticks({ total, left }: { total: number; left: number | null }) {
  const on = left ?? total;
  return (
    <div className={styles.ticks} data-urgent={on <= 5} aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-on={i < on} />
      ))}
    </div>
  );
}

function SquadStrip({ squad, max }: { squad: Squad; max: number }) {
  const indian = squad.squad_count - squad.overseas_count;
  const text = `Your squad: ${squad.squad_count} of ${max}, ${squad.overseas_count} overseas`;
  return (
    <section className={styles.squad} aria-label="Your squad">
      <div className={styles.row}>
        <span data-testid="squad">{text}</span>
        <strong data-testid="purse">{formatCr(squad.purse_lakh)} left</strong>
      </div>
      <div className={styles.slots} aria-hidden="true">
        {Array.from({ length: max }, (_, i) => (
          <span key={i} data-kind={i < indian ? "indian" : i < squad.squad_count ? "overseas" : "empty"} />
        ))}
      </div>
      <div className={styles.key} aria-hidden="true">
        <span><i style={{ background: "var(--indian)" }} />Indian</span>
        <span><i style={{ background: "var(--overseas)" }} />Overseas</span>
      </div>
    </section>
  );
}

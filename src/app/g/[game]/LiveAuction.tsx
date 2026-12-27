"use client";
import { Badge, Face, Slots } from "@/components/Sticker";
import { crore, formatCr } from "@/lib/money";
import { bowls as isBowler, type Figures, figuresOf, fullSeason } from "@/lib/room/figures";
import { textOn } from "@/lib/room/state";
import { isRtm, RTM_SECONDS } from "@/lib/room/rtm";
import type { Lot, Player, RoomState, Squad } from "@/lib/room/types";
import type { TeamOf } from "./Table";
import styles from "./room.module.css";

/** The room itself: who is up, the price, the countdown, what everyone can still spend, and who comes next. */
export function LiveAuction({ state, seconds, myId, team, next, online }: { state: RoomState; seconds: number | null; myId: string | null; team: TeamOf; next: number | null; online: ReadonlySet<string> }) {
  const { lot, player } = state;
  const mine = state.squads.find((s) => s.participant_id === myId);
  const you = (id: string | null) => (id && id === myId ? " (you)" : "");
  const over = lot?.status === "sold" || lot?.status === "unsold";
  if (!lot || !player || lot.status === "queued")
    return (
      <div className={styles.table}>
        <div className={styles.empty}>
          <h2>{lot || state.next.length ? "Waiting for the host" : "This part is finished"}</h2>
          <p>{lot || state.next.length ? "The first player appears here the moment the host starts. Keep this page open." : "Everyone here has been up. The admin decides what comes next."}</p>
        </div>
        <Money state={state} mine={mine} myId={myId} team={team} next={null} online={online} />
      </div>
    );
  return (
    <>
      <section className={styles.lot} aria-label="Player on the block" data-testid="lot" data-status={lot.status}>
        <Card key={lot.id} lot={lot} player={player} ordinal={lot.ordinal} />
        <div className={styles.block}>
          {lot.status === "sold" && <SoldBanner team={team(lot.sold_to)} you={you(lot.sold_to)} />}
          {lot.status === "unsold" && (
            <div className={styles.banner} style={{ background: "var(--surface-2)" }}>
              <strong>Unsold</strong>
              <span>Unsold players can return in the accelerated round.</span>
            </div>
          )}
          {lot.status !== "unsold" && (
            <div className={styles.price}>
              {lot.leader_id && <Badge code={team(lot.leader_id)?.code ?? "–"} size={54} />}
              <div aria-live="polite" aria-atomic="true">
                <span className={styles.label} data-testid="leader">{lot.leader_id ? <>{team(lot.leader_id)?.name}{you(lot.leader_id)}</> : "Opens at the base price"}</span>
                <span className={styles.amount} data-testid="price">₹{crore(lot.sold_lakh ?? lot.current_lakh ?? lot.base_lakh)}<small> Cr</small></span>
              </div>
              {!over && <Clock total={isRtm(lot) ? RTM_SECONDS : lot.timer_seconds} left={seconds} paused={lot.status === "paused"} />}
            </div>
          )}
          {state.bids.length > 1 && !over && !isRtm(lot) && (
            <ul className={styles.history} aria-label="Earlier bids">
              {state.bids.slice(1, 5).map((b) => <li key={b.id}>{team(b.participant_id)?.code} {crore(b.amount_lakh)}</li>)}
            </ul>
          )}
          {isRtm(lot) && <RtmSteps lot={lot} team={team} />}
        </div>
      </section>
      <div className={styles.table}><Money state={state} mine={mine} myId={myId} team={team} next={over ? null : next} online={online} /></div>
    </>
  );
}

/** The big sticker of the player who is up, with what you need to know about him around it. */
function Card({ player, lot, ordinal }: { player: Player; lot: Lot; ordinal: number }) {
  const figures = figuresOf(player.name);
  return (
    <div className={styles.stage}>
      <div className={styles.big}>
        <div className={styles.bigFace}><Face name={player.name} role={player.role} code={player.ipl_team} /><i aria-hidden="true">{ordinal}</i></div>
        <h2 data-testid="player">{player.name}</h2>
        <p>{player.role}, {player.nationality}</p>
      </div>
      <div className={styles.tags}>
        <span>Base {formatCr(lot.base_lakh)}</span>
        <span>{player.is_capped ? "Capped" : "Uncapped"}</span>
        {player.is_overseas && <span>Overseas</span>}
        <span>IPL: {player.ipl_team}</span>
        {figures && <LastSeason f={figures} role={player.role} />}
      </div>
    </div>
  );
}

function LastSeason({ f, role }: { f: Figures; role: string }) {
  const bowls = isBowler(role, f);
  return (
    <div className={styles.figures}>
      <small>{fullSeason(f.season)}</small>
      <strong>{bowls ? `${f.wickets} wkts` : `${f.runs} runs`}</strong>
      <small>{f.matches} match{f.matches === 1 ? "" : "es"}</small>
      {bowls ? f.economy !== null && <small>Economy {f.economy}</small> : f.strike_rate !== null && <small>Strike rate {f.strike_rate}</small>}
      {role === "All-rounder" && <small>{bowls ? `${f.runs} runs` : `${f.wickets} wkts`}</small>}
    </div>
  );
}

function SoldBanner({ team, you }: { team: { name: string; colour: string } | null; you: string }) {
  if (!team) return null;
  return (
    <div className={styles.banner} style={{ background: team.colour, color: textOn(team.colour) }} data-testid="sold">
      <span>Sold to</span>
      <strong>{team.name}{you}</strong>
    </div>
  );
}

/** The seconds, in a ring that empties. */
function Clock({ total, left, paused }: { total: number; left: number | null; paused: boolean }) {
  const now = left ?? total;
  return (
    <div className={styles.secs} role="timer" aria-label="Seconds left" data-urgent={!paused && now <= 5} style={{ "--left": Math.min(1, now / total) } as React.CSSProperties}>
      <strong data-testid="seconds">{left ?? "–"}</strong>
      <span>{paused ? "paused" : "sec"}</span>
    </div>
  );
}

const STEPS = ["rtm_offer", "rtm_raise", "rtm_decide"];
function RtmSteps({ lot, team }: { lot: Lot; team: TeamOf }) {
  const [holder, buyer] = [team(lot.rtm_holder_id)?.code, team(lot.leader_id)?.code];
  const now = STEPS.indexOf(lot.status);
  return (
    <ol className={styles.steps} aria-label="How RTM goes">
      {[`${holder} says yes or no`, `${buyer} may raise the price once`, `${holder} matches the final price, or stops`].map((t, i) => <li key={t} aria-current={i === now ? "step" : undefined} data-done={i < now}><b>{i + 1}</b>{t}</li>)}
    </ol>
  );
}

/** What the others can still spend, your own squad, and who is next. */
function Money({ state, mine, myId, team, next, online }: { online: ReadonlySet<string>;  state: RoomState; mine?: Squad; myId: string | null; team: TeamOf; next: number | null }) {
  const others = state.squads.filter((s) => s.participant_id !== myId && !state.out.includes(s.participant_id)).sort((a, b) => b.purse_lakh - a.purse_lakh);
  const { max_squad: max } = state.limits;
  return (
    <>
      {others.length > 0 && (
        <ul className={styles.purses} aria-label="What the others have left, in crore" style={{ gridTemplateColumns: `repeat(${others.length > 7 ? 5 : others.length}, minmax(0, 1fr))` }}>
          {others.map((s) => <li key={s.participant_id}><Badge code={team(s.participant_id)?.code ?? "–"} size={38} online={online.has(s.participant_id)} /><b>{crore(s.purse_lakh)}</b><small>{s.squad_count}/{max}</small></li>)}
        </ul>
      )}
      {mine && (
        <section className={styles.squad} aria-label="Your squad">
          <div className={styles.row}>
            <span data-testid="squad">{`Your squad: ${mine.squad_count} of ${max}, ${mine.overseas_count} overseas`}</span>
            <strong data-testid="purse">{formatCr(mine.purse_lakh)} left</strong>
          </div>
          <Slots count={mine.squad_count} overseas={mine.overseas_count} max={max} extra={next !== null} />
          {next !== null && <p>{formatCr(mine.purse_lakh - next)} left if you buy him for {formatCr(next)}</p>}
        </section>
      )}
      {state.next.length > 0 && (
        <section className={styles.next} aria-label="Up next">
          <span>Up next</span>
          <ul>{state.next.map((n) => <li key={n.lot_id}><b>{n.name}</b> {n.role.toLowerCase()}{n.is_overseas ? ", overseas" : ""}, {crore(n.base_lakh)}</li>)}</ul>
        </section>
      )}
    </>
  );
}

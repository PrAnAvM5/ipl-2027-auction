"use client";
import { useState } from "react";
import { SignOutButton } from "@/components/SignOutButton";
import { franchise } from "@/lib/franchises";
import { crore, formatCr } from "@/lib/money";
import { bidOptions } from "@/lib/room/bidding";
import { textOn } from "@/lib/room/state";
import type { RoomState, Squad } from "@/lib/room/types";
import { type Connection, useRoom } from "@/lib/room/useRoom";
import { useChat } from "@/lib/room/useChat";
import { useSounds } from "@/lib/room/useSounds";
import { useView } from "@/lib/room/useView";
import { BidDock } from "./BidDock";
import { Chat } from "./Chat";
import { HostBar } from "./HostBar";
import { Matches } from "./Matches";
import { Players } from "./Players";
import { Table } from "./Table";
import { Teams } from "./Teams";
import styles from "./room.module.css";

const CONNECTION: Record<Connection, string> = {
  connecting: "Connecting…",
  live: "Live",
  reconnecting: "Reconnecting…",
};

export function Room({ initial, me }: { initial: RoomState; me: { participantId: string; isAdmin: boolean } }) {
  const { state, connection, seconds, refresh, applyResult, listenToChat } = useRoom(initial);
  // Once the main auction is over the league opens on the table. The room comes back for the Mini Auction.
  const auctionOver = state.phase === "season" || state.phase === "trade_window";
  const view = useView(auctionOver ? "table" : "auction");
  const [chatOpen, setChatOpen] = useState(false);
  const chat = useChat(state, me.participantId, chatOpen, listenToChat);
  const { muted, toggle } = useSounds(state, seconds, me.participantId);
  const options = bidOptions(state, me.participantId);
  const { lot, player, set } = state;
  const mine = state.squads.find((s) => s.participant_id === me.participantId);
  const team = (id: string | null) => {
    const s = state.squads.find((x) => x.participant_id === id);
    const f = s && franchise(s.franchise_code);
    return s ? { code: s.franchise_code, name: f?.name ?? s.franchise_code, colour: f?.colour ?? "#888888" } : null;
  };
  const you = (id: string | null) => (id === me.participantId ? " (you)" : "");

  // One line about the player on the block, for when the auction itself is covered.
  const open = lot && (lot.status === "live" || lot.status === "paused");
  const strip = open && player && (
    <>
      <span>
        <b>{player.name}</b>
        <small>{lot.leader_id ? `${team(lot.leader_id)?.code}${you(lot.leader_id)} leads at ${formatCr(lot.current_lakh!)}` : `No bids yet, base ${formatCr(lot.base_lakh)}`}</small>
      </span>
      <strong>{lot.status === "paused" ? "Paused" : seconds === null ? "–" : `${seconds}s`}</strong>
    </>
  );

  return (
    <main className={styles.screen}>
      <header className={styles.head}>
        <div className={styles.brand}>
          <h1>IPL 2027 Auction</h1>
          {auctionOver && <span className={styles.where}>Season</span>}
          {set && lot && !auctionOver && (
            <span className={styles.where}>
              {set.name.startsWith("Set ") ? `${set.name} of ${set.count}` : set.name}, lot {lot.ordinal}/{set.size}
            </span>
          )}
        </div>
        <div className={styles.headRight}>
          <span className={styles.conn} data-state={connection} data-testid="connection" role="status">
            <i aria-hidden="true" />
            {CONNECTION[connection]}
          </span>
          <button type="button" className={styles.mute} onClick={toggle} aria-pressed={muted} aria-label="Mute sounds">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M11 5 6 9H3v6h3l5 4z" />
              {muted ? <path d="m16 9 5 6m0-6-5 6" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />}
            </svg>
          </button>
        </div>
      </header>

      <nav className={styles.tabs} aria-label="Sections">
        {!auctionOver && <a href="#auction" aria-current={view === "auction" ? "page" : undefined}>Auction</a>}
        {auctionOver && <a href="#table" aria-current={view === "table" ? "page" : undefined}>Table</a>}
        {auctionOver && <a href="#matches" aria-current={view === "matches" ? "page" : undefined}>Matches</a>}
        <a href="#teams" aria-current={view === "teams" ? "page" : undefined}>{auctionOver ? "Squads" : "Teams"}</a>
        <a href="#players" aria-current={view === "players" ? "page" : undefined}>Players</a>
        <button type="button" onClick={() => setChatOpen(true)} aria-label={chat.unread ? `Chat, ${chat.unread} new` : "Chat"}>
          Chat{chat.unread > 0 && <b aria-hidden="true">{chat.unread > 99 ? "99+" : chat.unread}</b>}
        </button>
      </nav>

      {view !== "auction" && strip && <a href="#auction" className={styles.strip} aria-label="Back to the auction">{strip}</a>}
      {view === "table" && <Table myId={me.participantId} team={team} />}
      {view === "matches" && <Matches myId={me.participantId} isAdmin={me.isAdmin} team={team} changeKey={state.last_chat_id} />}
      {view === "teams" && <Teams state={state} myId={me.participantId} over={auctionOver} />}
      {view === "players" && <Players changeKey={`${lot?.id}:${lot?.status}`} team={team} />}
      {view === "auction" && (
        <>
          {me.isAdmin && <HostBar state={state} applyResult={applyResult} refresh={refresh} />}

          {!lot || !player || lot.status === "queued" ? (
            <section className={styles.lot} aria-label="Player on the block">
              <div className={styles.empty}>
                <h2>{lot || state.next.length ? "Waiting for the host" : "Nothing to auction yet"}</h2>
                <p>
                  {lot || state.next.length
                    ? "The first player appears here the moment the host starts. Keep this page open."
                    : "The admin hasn’t made the auction sets yet."}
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
              {lot.status !== "sold" && lot.status !== "unsold" && <Ticks total={lot.timer_seconds} left={seconds} />}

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
      )}

      {chatOpen && (
        <Chat
          feed={chat.feed}
          myId={me.participantId}
          team={team}
          live={strip && <div className={styles.strip}>{strip}</div>}
          onClose={() => setChatOpen(false)}
          onSend={chat.send}
        />
      )}

      <footer className={styles.foot}>
        <span>
          <span data-testid="franchise">{team(me.participantId)?.name}</span>
          {me.isAdmin ? ", admin" : ""}
          {me.isAdmin && <a href="/admin" className={styles.adminLink}>Load auction result</a>}
          {me.isAdmin && <a href="/admin/season" className={styles.adminLink}>Load fixtures or forecast</a>}
        </span>
        <SignOutButton />
      </footer>

      {lot && options && (
        <BidDock key={lot.id} lot={lot} options={options} applyResult={applyResult} refresh={refresh} />
      )}
    </main>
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

"use client";
import Link from "next/link";
import { useState } from "react";
import { SignOutButton } from "@/components/SignOutButton";
import { franchise } from "@/lib/franchises";
import type { GameHeader } from "@/lib/game";
import { formatCr } from "@/lib/money";
import { bidOptions } from "@/lib/room/bidding";
import { isRtm } from "@/lib/room/rtm";
import type { RoomState } from "@/lib/room/types";
import { useChat } from "@/lib/room/useChat";
import { type Connection, useRoom } from "@/lib/room/useRoom";
import type { TradesView } from "@/lib/season/trades";
import { useRpc } from "@/lib/season/useRpc";
import { useSounds } from "@/lib/room/useSounds";
import { useView } from "@/lib/room/useView";
import { Asking } from "./Asking";
import { AuctionAdmin } from "./AuctionAdmin";
import { BidDock } from "./BidDock";
import { BottomBar } from "./BottomBar";
import { Chat } from "./Chat";
import { HostBar } from "./HostBar";
import { LeaveGame } from "./LeaveGame";
import { LiveAuction } from "./LiveAuction";
import { Matches } from "./Matches";
import { Players } from "./Players";
import { Recap } from "./Recap";
import { RtmDock } from "./RtmDock";
import { Rulebook } from "./Rulebook";
import { Table } from "./Table";
import { TakeTeam } from "./TakeTeam";
import { Teams } from "./Teams";
import { Trades } from "./Trades";
import game_ from "./game.module.css";
import styles from "./room.module.css";

const CONNECTION: Record<Connection, string> = { connecting: "Connecting…", live: "Live", reconnecting: "Reconnecting…" };
const ROOM = { marquee: "Marquee auction", main: "Main auction" } as const;

/** One game: its pages, the live auction when a room is open, and its two chats. */
export function Room({ initial, game }: { initial: RoomState; game: GameHeader }) {
  const myId = game.participant_id;
  const { state, connection, seconds, refresh, applyResult, listenToChat } = useRoom(initial, game.id);
  const { lot, player, set, open_room: room } = state;
  const season = state.phase === "season" || state.phase === "trade_window";
  const view = useView(room || !season ? "auction" : "leaderboard");
  const [chat, setChat] = useState<"main" | "auction" | null>(null);
  const mainChat = useChat("main", game.id, state, myId, chat === "main", listenToChat);
  const auctionChat = useChat("auction", game.id, state, myId, chat === "auction", listenToChat);
  const { muted, toggle } = useSounds(state, seconds, myId);
  const options = bidOptions(state, myId);
  const mine = state.squads.find((s) => s.participant_id === myId);
  const team = (id: string | null) => {
    const s = state.squads.find((x) => x.participant_id === id);
    const f = s && franchise(s.franchise_code);
    return s ? { code: s.franchise_code, name: f?.name ?? s.franchise_code, colour: f?.colour ?? "#888888" } : null;
  };

  // One line about the player on the block, for when the auction itself is covered.
  const running = lot && (lot.status === "live" || lot.status === "paused" || isRtm(lot));
  const strip = running && player && (
    <>
      <span>
        <b>{player.name}</b>
        <small>
          {isRtm(lot) ? `RTM, ${formatCr(lot.current_lakh!)}` : lot.leader_id ? `${team(lot.leader_id)?.code}${lot.leader_id === myId ? " (you)" : ""} leads at ${formatCr(lot.current_lakh!)}` : `No bids yet, base ${formatCr(lot.base_lakh)}`}
        </small>
      </span>
      <strong>{lot.status === "paused" ? "Paused" : seconds === null ? "–" : `${seconds}s`}</strong>
    </>
  );
  const { data: trades, reload: reloadTrades } = useRpc<TradesView>("trades_view", {}, state.trades);
  const offers = (trades?.trades ?? []).filter((t) => t.status === "open" && t.to_id === myId).map((t) => team(t.from_id)?.code ?? "A team");
  const count = (n: number) => (n > 0 ? <b className={game_.count}>{n > 99 ? "99+" : n}</b> : null);

  return (
    <main className={styles.screen}>
      <header className={styles.head}>
        <div className={game_.brand}>
          <Link href="/" prefetch={false} aria-label="Home">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m4 11 8-7 8 7v9h-5v-6H9v6H4z" /></svg>
          </Link>
          <div>
            <h1>{game.name}</h1>
            <span className={styles.where}>
              {room && set && lot ? `${set.name.startsWith("Set ") ? `${set.name} of ${set.count}` : set.name}, lot ${lot.ordinal}/${set.size}` : (team(myId)?.name ?? "You run this game")}
            </span>
          </div>
        </div>
        <div className={styles.headRight}>
          <span className={styles.conn} data-state={connection} data-testid="connection" role="status">
            <i aria-hidden="true" />
            {CONNECTION[connection]}
          </span>
          {room && (
            <button type="button" className={styles.mute} onClick={toggle} aria-pressed={muted} aria-label="Mute sounds">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 5 6 9H3v6h3l5 4z" />
                {muted ? <path d="m16 9 5 6m0-6-5 6" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />}
              </svg>
            </button>
          )}
        </div>
      </header>

      <Asking gameId={game.id} isAdmin={game.is_admin} isOwner={game.is_owner} offers={view === "trades" ? [] : offers} />
      {view !== "auction" && strip && <a href="#auction" className={styles.strip} aria-label="Back to the auction">{strip}</a>}
      {view === "leaderboard" && <Table myId={myId} team={team} />}
      {view === "matches" && <Matches myId={myId} isAdmin={game.is_admin} isOwner={game.is_owner} team={team} changeKey={state.last_chat.main} />}
      {view === "squad" && <Teams state={state} myId={myId} over={season} />}
      {view === "trades" && <Trades view={trades} state={state} myId={myId} isAdmin={game.is_admin} team={team} reload={() => { reloadTrades(); void refresh(); }} />}
      {view === "players" && <Players changeKey={`${lot?.id}:${lot?.status}`} team={team} />}
      {view === "rulebook" && <Rulebook gameId={game.id} isAdmin={game.is_admin} />}
      {view === "more" && (
        <section className={styles.panel} aria-label="More">
          <ul className={game_.more}>
            <li><button type="button" onClick={() => setChat("main")} aria-label={mainChat.unread ? `Main chat, ${mainChat.unread} new` : "Main chat"}><span>Main chat<small>Everyone in {game.name}</small></span>{count(mainChat.unread)}</button></li>
            <li><a href="#trades"><span>Trades<small>Offer a trade, or see every trade so far</small></span>{count(offers.length)}</a></li>
            <li><a href="#rulebook"><span>Rulebook<small>How this game works</small></span></a></li>
            <li><a href="#players"><span>Players<small>Everyone in the IPL, and who owns them</small></span></a></li>
            {game.is_admin && <li><a href={`/g/${game.id}/admin`}><span>Manage {game.name}<small>Invites, squads, teams and settings</small></span></a></li>}
            <li><Link href="/" prefetch={false}><span>All games<small>Back to the home page</small></span></Link></li>
          </ul>
          {myId && game.team && !game.is_owner && <LeaveGame name={game.name} team={game.team} leaving={game.leaving} />}
          <SignOutButton />
        </section>
      )}
      {(view === "auction" || view === "squad") && !myId && <TakeTeam />}
      {view === "auction" && !room && game.is_admin && <AuctionAdmin state={state} gameId={game.id} gameName={game.name} refresh={refresh} />}
      {view === "auction" && !room && <Recap key={state.squads.map((s) => s.purse_lakh).join()} state={state} team={team} isAdmin={game.is_admin} />}
      {view === "auction" && room && (
        <>
          <div className={game_.roomHead}>
            <h2>{ROOM[room]}</h2>
            <button type="button" onClick={() => setChat("auction")} aria-label={auctionChat.unread ? `Auction chat, ${auctionChat.unread} new` : "Auction chat"}>Auction chat{count(auctionChat.unread)}</button>
          </div>
          {game.is_admin && <HostBar state={state} applyResult={applyResult} refresh={refresh} />}
          <LiveAuction state={state} seconds={seconds} myId={myId} team={team} />
          {game.is_admin && <AuctionAdmin state={state} gameId={game.id} gameName={game.name} refresh={refresh} />}
        </>
      )}

      {chat && (
        <Chat
          key={chat}
          title={chat === "main" ? "Main chat" : "Auction chat"}
          hint={chat === "main" ? game.name : "Messages disappear after 6 hours"}
          feed={(chat === "main" ? mainChat : auctionChat).feed}
          myId={myId}
          canSend={!!myId || game.is_admin}
          team={team}
          live={strip && <div className={styles.strip}>{strip}</div>}
          onClose={() => setChat(null)}
          onSend={(chat === "main" ? mainChat : auctionChat).send}
        />
      )}

      <div className={game_.bottom}>
        {lot && player && isRtm(lot) && <RtmDock key={`${lot.id}:${lot.status}`} lot={lot} player={player} myId={myId} max={mine?.purse_lakh ?? 0} team={team} applyResult={applyResult} refresh={refresh} />}
        {lot && options && <BidDock key={lot.id} lot={lot} options={options} applyResult={applyResult} refresh={refresh} />}
        <BottomBar view={view} live={!!room} unread={mainChat.unread} />
      </div>
    </main>
  );
}

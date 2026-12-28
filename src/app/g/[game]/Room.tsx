"use client";
import Link from "next/link";
import { useState } from "react";
import { franchise } from "@/lib/franchises";
import type { GameHeader } from "@/lib/game";
import { formatCr } from "@/lib/money";
import { bidOptions } from "@/lib/room/bidding";
import { chatOrder, type FeedItem, type TeamChat } from "@/lib/room/chat";
import { isRtm } from "@/lib/room/rtm";
import type { RoomState } from "@/lib/room/types";
import { useChat } from "@/lib/room/useChat";
import { type Connection, useRoom } from "@/lib/room/useRoom";
import type { Replacement, TradesView } from "@/lib/season/trades";
import { useCame } from "@/lib/season/first";
import { useRpc } from "@/lib/season/useRpc";
import { useOnline } from "@/lib/room/useOnline";
import { useSounds } from "@/lib/room/useSounds";
import { useView } from "@/lib/room/useView";
import { Asking } from "./Asking";
import { AuctionAdmin } from "./AuctionAdmin";
import { AuctionSetup, NextStep } from "./AuctionSetup";
import { BidDock } from "./BidDock";
import { BotBar } from "./BotBar";
import { BottomBar } from "./BottomBar";
import { type ChatTab, ChatWindow, Thread } from "./Chat";
import { HostBar } from "./HostBar";
import { LeaveGame } from "./LeaveGame";
import { LiveAuction } from "./LiveAuction";
import { Matches } from "./Matches";
import { OwnRetentions } from "./Retentions";
import { Players } from "./Players";
import { Recap } from "./Recap";
import { RtmDock } from "./RtmDock";
import { Rulebook } from "./Rulebook";
import { ShortRules } from "./ShortRules";
import { Sets } from "./Sets";
import { Sheet } from "./Sheet";
import { SquadTabs } from "./SquadTabs";
import { Table } from "./Table";
import { TakeTeam } from "./TakeTeam";
import { Teams } from "./Teams";
import { TeamThread } from "./TeamThread";
import { Trades } from "./Trades";
import game_ from "./game.module.css";
import styles from "./room.module.css";

const CONNECTION: Record<Connection, string> = { connecting: "Connecting…", live: "Live", reconnecting: "Reconnecting…" };
const ROOM = { marquee: "Marquee set", main: "Main auction" } as const;

/** One game: its pages, the live auction when a room is open, and its chats. */
export function Room({ initial, game }: { initial: RoomState; game: GameHeader }) {
  const myId = game.participant_id;
  const { state, connection, seconds, ring, refresh, applyResult, listenToChat } = useRoom(initial, game.id, myId);
  const { lot, player, set, open_room: room } = state;
  const season = state.phase === "season" || state.phase === "trade_window";
  const { view, part } = useView(room || !season ? "auction" : "leaderboard");
  const [chat, setChat] = useState<string | null>(null); // "main", "auction" or the other team
  const [sheet, setSheet] = useState<"sets" | "teams" | null>(null);
  const { first } = useCame();
  const mainChat = useChat("main", game.id, state, myId, chat === "main", listenToChat, first.chat_main as FeedItem[] | undefined);
  const auctionChat = useChat("auction", game.id, state, myId, chat === "auction", listenToChat, first.chat_auction as FeedItem[] | undefined);
  const { muted, toggle } = useSounds(state, seconds, myId);
  const online = useOnline(game.id, myId);
  const [tools, setTools] = useState(false);
  // The options sit below the auction, so opening them goes there.
  const toggleTools = () => {
    setTools(!tools);
    if (tools) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => document.getElementById("auction-options")?.scrollIntoView({ behavior: calm ? "auto" : "smooth" }));
  };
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
  const { data: trades, reload: reloadTrades } = useRpc<TradesView>("trades_view", {}, `${state.trades}:${state.phase}`); // trades open when the auction ends
  const offers = (trades?.trades ?? []).filter((t) => t.status === "open" && t.to_id === myId).map((t) => team(t.from_id)?.code ?? "A team");
  const { data: swaps, reload: reloadSwaps } = useRpc<Replacement[]>("replacements_view", {}, state.replacements);
  const injuries = game.is_admin ? (swaps ?? []).filter((r) => r.status === "open").map((r) => team(r.participant_id)?.code ?? "A team") : [];
  const waiting = offers.length + injuries.length;

  // Every chat in one window: everyone, the auction while it is on, and each team in private.
  const news = `${state.chats}:${ring}`;
  const { data: teamChats, reload: reloadChats } = useRpc<TeamChat[]>("team_chats", {}, news);
  const partners = myId ? chatOrder(state.squads.filter((s) => s.participant_id !== myId && state.taken.includes(s.participant_id)), teamChats ?? []) : [];
  const tabs: ChatTab[] = [
    ...(room ? [{ id: "auction", label: "Auction", unread: auctionChat.unread }] : []),
    { id: "main", label: "Everyone", unread: mainChat.unread },
    ...partners.map((s) => ({ id: s.participant_id, label: s.franchise_code, colour: team(s.participant_id)?.colour, online: online.has(s.participant_id), unread: chat === s.participant_id ? 0 : (teamChats?.find((c) => c.with_id === s.participant_id)?.unread ?? 0) })),
  ];
  const unread = tabs.reduce((n, t) => n + t.unread, 0);
  const partner = partners.find((s) => s.participant_id === chat);
  const [ownAmount, setOwnAmount] = useState(false); // stays open from one player to the next

  return (
    <main className={styles.screen} data-page={view}>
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
            <span>{CONNECTION[connection]}</span>
          </span>
          {room && (
            <button type="button" className={styles.mute} onClick={toggle} aria-pressed={muted} aria-label="Mute sounds">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M11 5 6 9H3v6h3l5 4z" />
                {muted ? <path d="m16 9 5 6m0-6-5 6" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" />}
              </svg>
            </button>
          )}
          {/* Opens where there is something new. */}
          <button type="button" className={game_.chats} onClick={() => setChat((tabs.find((t) => t.unread) ?? tabs[0]).id)} aria-label={unread ? `Chats, ${unread} new` : "Chats"}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z" /></svg>
            {unread > 0 && <b aria-hidden="true">{unread > 99 ? "99+" : unread}</b>}
          </button>
        </div>
      </header>

      <Asking gameId={game.id} isAdmin={game.is_admin} isOwner={game.is_owner} offers={view === "trades" || room ? [] : offers} injuries={view === "trades" || room ? [] : injuries} />
      {game.bots && game.is_owner && <BotBar gameId={game.id} view={view} season={season} changeKey={`${state.phase}:${state.pulse}`} refresh={() => void refresh()} />}
      {view !== "auction" && strip && <a href="#auction" className={styles.strip} aria-label="Back to the auction">{strip}</a>}
      {view === "leaderboard" && <Table myId={myId} team={team} />}
      {view === "matches" && <Matches myId={myId} isAdmin={game.is_admin} isOwner={game.is_owner} team={team} changeKey={state.last_chat.main} />}
      {(view === "squad" || view === "players" || view === "trades") && <SquadTabs view={view} offers={waiting} />}
      {view === "squad" && <Teams state={state} myId={myId} over={season} trading={!!trades?.open} online={online} onChat={setChat} album />}
      {view === "trades" && <Trades view={trades} swaps={swaps ?? []} part={part} online={online} state={state} myId={myId} isAdmin={game.is_admin} team={team} reload={() => { reloadTrades(); reloadSwaps(); void refresh(); }} />}
      {view === "players" && <Players changeKey={`${lot?.id}:${lot?.status}:${state.phase}:${state.trades}:${state.replacements}`} team={team} />}
      {view === "rulebook" && <Rulebook gameId={game.id} isAdmin={game.is_admin} />}
      {view === "more" && <ShortRules state={state} />}
      {view === "more" && (
        <section className={styles.panel} aria-label="More">
          <ul className={game_.more}>
            <li><a href="#rulebook"><span>Rulebook<small>How this game works</small></span></a></li>
            {game.is_admin && <li><a href={`/g/${game.id}/admin`}><span>Manage {game.name}<small>Teams, squads and settings</small></span></a></li>}
            <li><Link href="/settings" prefetch={false}><span>Your account<small>Sign out, privacy, delete</small></span></Link></li>
          </ul>
          {myId && game.team && !game.is_owner && <LeaveGame name={game.name} team={game.team} leaving={game.leaving} />}
        </section>
      )}
      {(view === "auction" || view === "squad") && !myId && <TakeTeam />}
      {view === "auction" && (room || !season) && (
        <div className={game_.roomHead}>
          <h2>{room ? ROOM[room] : "Auction"}</h2>
          <div>
            <button type="button" onClick={() => setSheet("sets")}>Sets</button>
            <button type="button" onClick={() => setSheet("teams")}>Teams</button>
            {room && game.is_admin && (
              <button type="button" className={game_.gear} aria-label="Auction options" title="Auction options" aria-expanded={tools} onClick={toggleTools}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9" /><circle cx="16" cy="7" r="2.6" /><circle cx="8" cy="17" r="2.6" /></svg>
              </button>
            )}
          </div>
        </div>
      )}
      {view === "auction" && state.phase === "setup" && !room && mine && !state.out.includes(mine.participant_id) && <OwnRetentions squad={mine} refresh={refresh} />}
      {view === "auction" && !room && !season && game.is_admin && <AuctionSetup state={state} gameId={game.id} refresh={refresh} onShow={() => setSheet("sets")} />}
      {view === "auction" && !room && <Recap key={state.squads.map((s) => s.purse_lakh).join()} state={state} team={team} isAdmin={game.is_admin} />}
      {view === "auction" && !room && game.is_admin && <AuctionAdmin state={state} gameId={game.id} gameName={game.name} refresh={refresh} />}
      {view === "auction" && room && (
        <>
          {game.is_admin && <HostBar state={state} applyResult={applyResult} refresh={refresh} />}
          {game.is_admin && <NextStep state={state} refresh={refresh} />}
          <LiveAuction state={state} seconds={seconds} myId={myId} team={team} next={options?.can ? options.min : null} online={online} />
          {game.is_admin && tools && <AuctionAdmin state={state} gameId={game.id} gameName={game.name} refresh={refresh} />}
        </>
      )}

      {sheet === "sets" && <Sets room={room} lot={lot} news={`${state.sets}:${state.phase}:${lot?.id}:${lot?.status}`} team={team} live={strip && <div className={styles.strip}>{strip}</div>} onClose={() => setSheet(null)} />}
      {sheet === "teams" && (
        <Sheet title="Teams" hint="Tap a team to see its squad" live={strip && <div className={styles.strip}>{strip}</div>} onClose={() => setSheet(null)}>
          <div className={styles.sheet}><Teams state={state} myId={myId} over={season} trading={!!trades?.open} online={online} onChat={(id) => { setSheet(null); setChat(id); }} /></div>
        </Sheet>
      )}
      {chat && (
        <ChatWindow
          title={partner ? `${partner.franchise_code}, ${partner.display_name}` : chat === "auction" ? "Auction chat" : "Main chat"}
          hint={partner ? "Only you two. Deleted after 30 days" : chat === "auction" ? "Messages disappear after 6 hours" : `Everyone in ${game.name}`}
          tabs={tabs}
          about={partner && <><span>{online.has(partner.participant_id) ? "Online now" : "Not online"}</span><span>Purse <b>{formatCr(partner.purse_lakh)}</b></span><span><b>{partner.squad_count}</b> of {state.limits.max_squad}</span><span>OS <b>{partner.overseas_count}</b></span></>}
          open={chat}
          live={strip && <div className={styles.strip}>{strip}</div>}
          action={partner && trades?.open && myId && !state.out.includes(myId) && !state.out.includes(partner.participant_id) && (offers.includes(partner.franchise_code)
            ? <a href="#trades" onClick={() => setChat(null)}>See their offer</a>
            : <a href={`#trades/${partner.franchise_code}`} onClick={() => setChat(null)}>Offer a trade</a>)}
          onOpen={setChat}
          onClose={() => setChat(null)}
        >
          {partner && myId
            ? <TeamThread key={chat} partner={chat} myId={myId} team={team} news={news} onRead={reloadChats} />
            : <Thread key={chat} feed={(chat === "auction" ? auctionChat : mainChat).feed} myId={myId} canSend={!!myId || game.is_admin} team={team} onSend={(chat === "auction" ? auctionChat : mainChat).send} />}
        </ChatWindow>
      )}

      <div className={game_.bottom}>
        {lot && player && isRtm(lot) && <RtmDock key={`${lot.id}:${lot.status}`} lot={lot} player={player} myId={myId} max={mine?.purse_lakh ?? 0} team={team} applyResult={applyResult} refresh={refresh} />}
        {lot && options && <BidDock key={lot.id} lot={lot} options={options} own={ownAmount} onOwn={() => setOwnAmount(!ownAmount)} applyResult={applyResult} refresh={refresh} />}
        <BottomBar view={view} live={!!room} waiting={waiting} />
      </div>
    </main>
  );
}

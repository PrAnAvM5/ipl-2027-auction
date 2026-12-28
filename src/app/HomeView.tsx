import Link from "next/link";
import { Heroes } from "@/components/Heroes";
import { KeepFresh } from "@/components/KeepFresh";
import { Signature } from "@/components/Signature";
import { Badge } from "@/components/Sticker";
import { type HomeState, ordinal, stageOf } from "@/lib/game";
import { LocalTime } from "./LocalTime";
import { NewGame } from "./NewGame";
import styles from "./home.module.css";

/** A card for every game with where you stand in it, then the next match. */
export function HomeView({ home, email }: { home: HomeState; email: string }) {
  const { next_match: next, waiting, is_owner } = home, games = home.games.filter((g) => !g.bots), bots = home.games.filter((g) => g.bots);

  return (
    <main className={styles.screen} data-page="home">
      <KeepFresh />
      <div className={styles.top}>
        <header>
          <h1>IPL 2027 Auction</h1>
          <Link href="/settings" prefetch={false} className={styles.settings}>Settings</Link>
        </header>
        <Heroes />
      </div>

      {waiting.map((w) => (
        <p key={w.game + w.code} className={styles.waiting}>You asked to join {w.game} as {w.code}. It appears here once an admin says yes.</p>
      ))}

      {games.length > 0 ? (
        <section aria-label="Your games" className={styles.first}>
          <h2 className={styles.hidden}>Your games</h2>
          <ul className={styles.games}>
            {games.map((g) => (
              <li key={g.id} data-colour={g.colour}>
                <a href={`/g/${g.id}`}>
                  <span className={styles.line}><b>{g.name}</b><i data-live={!!g.open_room}>{stageOf(g)}</i></span>
                  <span className={styles.line}>
                    <span className={styles.who}>{g.team && <Badge code={g.team} size={42} />}<span>{g.team ? `You are ${g.team}` : "You run this game"}<small>{g.teams ? `${g.teams} team${g.teams === 1 ? "" : "s"}` : "No teams yet"}</small></span></span>
                    {g.rank ? <span className={styles.rank}><strong>{ordinal(g.rank)}</strong><small>{(g.points ?? 0).toLocaleString("en-IN")} points</small></span> : null}
                  </span>
                  {g.open_room ? <em>Go to the auction</em> : null}
                </a>
                {g.requests > 0 && <a className={styles.requests} href={`/g/${g.id}/admin`}>{g.requests} {g.requests === 1 ? "person wants" : "people want"} to join</a>}
                {g.leaving > 0 && <a className={styles.requests} href={`/g/${g.id}/admin`}>{g.leaving} {g.leaving === 1 ? "person wants" : "people want"} to leave</a>}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        !waiting.length && (
          <section className={`${styles.none} ${styles.first}`}>
            <h2>You’re not in a game yet</h2>
            <p>You’re signed in as <strong>{email}</strong>. Ask the admin of your game for the invite link and open it on this phone.</p>
          </section>
        )
      )}

      {games.length > 0 && (
        <section className={styles.match} aria-label="Next match">
          <p className={styles.label}>Next match</p>
          {next ? (
            <>
              <div className={styles.versus}><Badge code={next.home} size={48} />v<Badge code={next.away} size={48} /><p><LocalTime iso={next.starts_at} />{next.venue ? `, ${next.venue}` : ""}</p></div>
              {games.filter((g) => g.team).map((g) => <p key={g.id} className={styles.playing}><span>{g.name}</span><b>{g.playing_next.length ? `${g.playing_next.length} of yours play` : "None of yours play"}</b></p>)}
            </>
          ) : (
            <p className={styles.when}>IPL 2027 is expected to start on 27 March. The match list isn’t out yet.</p>
          )}
        </section>
      )}
      {is_owner && <NewGame />}
      {home.bots && (
        <section className={styles.match} aria-label="Bot matches">
          <p className={styles.label}>Bot matches</p>
          <p className={styles.when}>Let bots play whole games to find bugs. Only you see this, and only on staging.</p>
          {bots.map((g) => <a key={g.id} className={styles.bot} href={`/g/${g.id}`}><b>{g.name}</b><span>{stageOf(g)}</span></a>)}
          <Link href="/bots" prefetch={false} className={styles.botStart}>{bots.length ? "Start and reports" : "Start a bot match"}</Link>
        </section>
      )}
      <Signature />
    </main>
  );
}

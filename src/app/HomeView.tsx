import Link from "next/link";
import { KeepFresh } from "@/components/KeepFresh";
import { Signature } from "@/components/Signature";
import { franchise } from "@/lib/franchises";
import { type HomeState, ordinal, stageOf } from "@/lib/game";
import { LocalTime } from "./LocalTime";
import { NewGame } from "./NewGame";
import styles from "./home.module.css";

/** Next match and ranks on top, then a card for every game. */
export function HomeView({ home, email }: { home: HomeState; email: string }) {
  const { games, next_match: next, waiting, is_owner } = home;
  const mine = games.filter((g) => g.team);

  return (
    <main className={styles.screen}>
      <KeepFresh />
      <header>
        <h1>IPL 2027 Auction</h1>
        <Link href="/settings" prefetch={false} className={styles.settings}>Settings</Link>
      </header>

      {games.length > 0 && (
        <section className={styles.match} aria-label="Next match">
          <p className={styles.label}>Next match</p>
          {next ? (
            <>
              <div className={styles.versus}>
                {[next.home, next.away].map((c) => <span key={c}><i style={{ background: franchise(c)?.colour }} aria-hidden="true" />{c}</span>)}
              </div>
              <p className={styles.when}><LocalTime iso={next.starts_at} />{next.venue ? `, ${next.venue}` : ""}</p>
            </>
          ) : (
            <p className={styles.when}>The IPL 2027 fixtures aren’t out yet.</p>
          )}
          {mine.length > 0 && (
            <ul className={styles.ranks} aria-label="Your ranks">
              {mine.map((g) => (
                <li key={g.id} data-colour={g.colour}>
                  <b>{g.rank ? ordinal(g.rank) : "–"}</b>
                  <span>{g.name}<small>{g.rank ? `${(g.points ?? 0).toLocaleString("en-IN")} points` : "Starts with the first match"}</small></span>
                  {next && <em>{g.playing_next.length ? `${g.playing_next.length} playing` : "None playing"}</em>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {waiting.map((w) => (
        <p key={w.game + w.code} className={styles.waiting}>You asked to join {w.game} as {w.code}. It appears here once an admin says yes.</p>
      ))}

      {games.length > 0 ? (
        <section aria-label="Your games">
          <h2>Your games</h2>
          <ul className={styles.games}>
            {games.map((g) => (
              <li key={g.id} data-colour={g.colour}>
                <a href={`/g/${g.id}`}>
                  <b>{g.name}</b>
                  <span>{stageOf(g)}</span>
                  <small>{[g.team ? `You are ${g.team}` : "You run this game", g.teams ? `${g.teams} team${g.teams === 1 ? "" : "s"}` : null].filter(Boolean).join(", ")}</small>
                  {g.open_room && <em>Join now</em>}
                </a>
                {g.requests > 0 && <a className={styles.requests} href={`/g/${g.id}/admin`}>{g.requests} {g.requests === 1 ? "person wants" : "people want"} to join</a>}
                {g.leaving > 0 && <a className={styles.requests} href={`/g/${g.id}/admin`}>{g.leaving} {g.leaving === 1 ? "person wants" : "people want"} to leave</a>}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        !waiting.length && (
          <section className={styles.none}>
            <h2>You’re not in a game yet</h2>
            <p>You’re signed in as <strong>{email}</strong>. Ask the admin of your game for the invite link and open it on this phone.</p>
          </section>
        )
      )}
      {is_owner && <NewGame />}
      <Signature />
    </main>
  );
}

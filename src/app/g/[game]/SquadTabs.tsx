import styles from "./game.module.css";

/** Everything about players is one place: whose they are, who is free, and how they change hands. */
export function SquadTabs({ view, offers }: { view: "squad" | "players" | "trades"; offers: number }) {
  return (
    <nav className={styles.tabs} aria-label="Squad">
      <a href="#squad" aria-current={view === "squad" ? "page" : undefined}>Teams</a>
      <a href="#players" aria-current={view === "players" ? "page" : undefined}>Players</a>
      <a href="#trades" aria-current={view === "trades" ? "page" : undefined} aria-label={offers ? `Trades, ${offers} waiting` : undefined}>Trades{offers > 0 && <b>{offers}</b>}</a>
    </nav>
  );
}

import type { View } from "@/lib/room/useView";
import styles from "./game.module.css";

const ITEMS: { view: View; label: string; icon: string }[] = [
  { view: "leaderboard", label: "Leaderboard", icon: "M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4" },
  { view: "matches", label: "IPL Matches", icon: "M5 6h14v13H5zM5 10h14M9 4v4M15 4v4" },
  { view: "auction", label: "Auction", icon: "m13 5 6 6M10 8l6 6M14.5 6.5l-6 6M11.5 9.5 4 17l3 3 7.5-7.5M13 20h7" },
  { view: "squad", label: "Squad", icon: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6M3.5 19c.4-3 2.5-4.8 5.500-4.800s5.100 1.800 5.500 4.800M16 5.200a3 3 0 0 1 0 5.600M17.500 14.600c1.800.7 2.800 2.200 3 4.400" },
  { view: "more", label: "More", icon: "M6 12h.01M12 12h.01M18 12h.01" },
];
const UNDER_MORE = new Set<View>(["players", "rulebook", "trades"]);

export function BottomBar({ view, live, unread }: { view: View; live: boolean; unread: number }) {
  const here = UNDER_MORE.has(view) ? "more" : view;
  return (
    <nav className={styles.bar} aria-label="Game">
      {ITEMS.map((x) => {
        const news = x.view === "more" && unread > 0;
        return (
          <a key={x.view} href={`#${x.view}`} aria-current={here === x.view ? "page" : undefined} aria-label={news ? `More, ${unread} new messages` : x.view === "auction" && live ? "Auction, open now" : undefined}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={x.view === "more" ? 3 : 1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={x.icon} /></svg>
            {x.label}
            {(news || (x.view === "auction" && live)) && <i data-live={x.view === "auction"} aria-hidden="true">{news ? (unread > 99 ? "99+" : unread) : null}</i>}
          </a>
        );
      })}
    </nav>
  );
}

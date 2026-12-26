"use client";
import { usePathname } from "next/navigation";
import styles from "../game.module.css";

/** Every admin page is one tap from every other. */
export function AdminTabs({ gameId, isOwner }: { gameId: number; isOwner: boolean }) {
  const path = usePathname();
  const base = `/g/${gameId}/admin`;
  const tabs = [["Teams", base], ["Squads", `${base}/squads`], ...(isOwner ? [["Season", `${base}/season`]] : []), ["Settings", `${base}/settings`]];
  return (
    <nav className={styles.tabs} aria-label="Manage">
      {tabs.map(([label, href]) => <a key={href} href={href} aria-current={path === href ? "page" : undefined}>{label}</a>)}
    </nav>
  );
}

import type { ReactNode } from "react";
import { requireGame } from "@/lib/me";
import { AdminTabs } from "./AdminTabs";
import styles from "./admin.module.css";

export default async function AdminLayout({ params, children }: { params: Promise<{ game: string }>; children: ReactNode }) {
  const game = await requireGame(params, "admin");
  return (
    <div data-page="admin" data-colour={game.colour}>
      <header className={styles.top}>
        <a href={`/g/${game.id}#more`}>Back to {game.name}</a>
        <AdminTabs gameId={game.id} isOwner={game.is_owner} />
      </header>
      {children}
    </div>
  );
}

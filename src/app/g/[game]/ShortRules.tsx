import { crore } from "@/lib/money";
import type { RoomState } from "@/lib/room/types";
import room from "./room.module.css";
import styles from "./game.module.css";

/** The rules people ask about most, from this game's own settings. The full text is one tap further. */
export function ShortRules({ state: { limits, steps } }: { state: Pick<RoomState, "limits" | "steps"> }) {
  const rungs = [...steps].sort((a, b) => a.from_lakh - b.from_lakh);
  const rules: [string, string][] = [
    [`${limits.min_squad} to ${limits.max_squad}`, `players in a squad, ${limits.max_overseas} overseas at most`],
    ["6 to keep", "retained and RTM together. 5 capped, 2 uncapped"],
    [rungs.map((s) => `+${s.step_lakh}`).join(", "), `lakh a bid${rungs.length > 1 ? `, more from ${rungs.slice(1).map((s) => `₹${crore(s.from_lakh)} Cr`).join(" and ")}` : ""}`],
    ["Monday", "a traded player starts to score for his new team"],
    ["×2 points", "for your players in one match, with a Power Surge"],
    ["0 points", "for the rival’s player you hit with your Kill Switch"],
  ];
  return (
    <section aria-label="The short rules">
      <h2 className={room.title}>Rules in short</h2>
      <ul className={styles.shortRules}>{rules.map(([k, v]) => <li key={k}><b>{k}</b>{v}</li>)}</ul>
    </section>
  );
}

"use client";
import { LocalTime } from "@/app/LocalTime";
import { matchName } from "@/lib/season/season";
import { useRpc } from "@/lib/season/useRpc";
import styles from "../admin.module.css";

type Where = { match_no: number | null; stage: string | null; home: string; away: string };
export interface Scores {
  runs: { source: "cricsheet" | "scorecard"; tried_at: string; ok_at: string | null; note: string | null }[];
  late: (Where & { provisional: boolean })[];
  log: (Partial<Where> & { id: number; at: string; source: string; problem: boolean; body: string })[];
}
const NAME = { cricsheet: "Cricsheet, the final points", scorecard: "CricketData, the provisional points" };

/** What the two sources delivered, what they didn't, and every change of points since. */
export function ScoreLog({ initial }: { initial: Scores | null }) {
  const { data } = useRpc<Scores>("admin_score_log", {});
  const s = data ?? initial;
  if (!s) return null;
  return (
    <section className={styles.block} aria-label="Match points">
      <h1>Match points</h1>
      {s.late.length > 0 && <div className={styles.error} role="alert"><b>Late:</b> {s.late.map((m) => `${matchName(m)} (${m.provisional ? "still provisional" : "no points yet"})`).join("; ")}</div>}
      <ul>
        {(["cricsheet", "scorecard"] as const).map((k) => {
          const r = s.runs.find((x) => x.source === k);
          return <li key={k}><b>{NAME[k]}:</b> {!r ? "hasn’t run yet. It starts in March." : <>{r.ok_at ? <>last worked <LocalTime iso={r.ok_at} /></> : "never worked so far"}{r.ok_at !== r.tried_at && <small>Last try <LocalTime iso={r.tried_at} />: {r.note}</small>}</>}</li>;
        })}
      </ul>
      <details className={styles.format}>
        <summary>Log ({s.log.length})</summary>
        {s.log.length ? <ul>{s.log.map((l) => <li key={l.id}><LocalTime iso={l.at} />{l.home && l.away ? `, ${matchName(l as Where)}` : ""}: {l.problem ? <small>{l.body}</small> : l.body}</li>)}</ul> : <p>Nothing has happened yet.</p>}
      </details>
    </section>
  );
}

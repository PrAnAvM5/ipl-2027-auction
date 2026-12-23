"use client";
import { useState } from "react";
import { formatCr, parseCrInput } from "@/lib/money";
import { rtmStep } from "@/lib/room/rtm";
import type { Lot, Player } from "@/lib/room/types";
import { useAction } from "@/lib/room/useAction";
import type { TeamOf } from "./Table";
import styles from "./room.module.css";

/** Right to match: the old team claims, the buyer raises once or keeps the price, the old team decides. */
export function RtmDock({ lot, player, myId, max, team, applyResult, refresh }: {
  lot: Lot;
  player: Player;
  myId: string | null;
  max: number;
  team: TeamOf;
  applyResult: (lot: Lot) => void;
  refresh: () => Promise<boolean>;
}) {
  const { run, busy, error, setError } = useAction(applyResult, refresh);
  const [text, setText] = useState("");
  const step = rtmStep(lot, myId, (id) => (id === myId ? "You" : team(id)?.code ?? "The other team"));
  const price = formatCr(lot.current_lakh ?? 0);
  const buyer = team(lot.leader_id)?.code;
  const raise = () => {
    const lakh = parseCrInput(text);
    if (lakh === null) return setError("Type an amount in crore, like 6.5.");
    if (lakh <= (lot.current_lakh ?? 0)) return setError(`Type more than ${price}, or keep the price.`);
    if (lakh > max) return setError(`You only have ${formatCr(max)}.`);
    void run("rtm_raise", { p_amount_lakh: lakh });
  };
  const two = (yes: string, onYes: () => void, no: string, onNo: () => void) => (
    <div className={styles.choice}>
      <button type="button" className={styles.yes} disabled={busy} onClick={onYes}>{yes}</button>
      <button type="button" disabled={busy} onClick={onNo}>{no}</button>
    </div>
  );
  return (
    <div className={styles.dock} role="group" aria-label="Right to match">
      {error && <p className={styles.problem} role="alert">{error}</p>}
      {step.act === "wait" && <p className={styles.reason} data-testid="rtm-wait">{step.text}</p>}
      {step.act === "offer" && (
        <>
          <p className={styles.reason}>{player.name} went to {buyer} for {price}. Use your RTM to take him back? {buyer} may raise the price once.</p>
          {two("Use RTM", () => run("rtm_respond", { p_use: true }), "Let him go", () => run("rtm_respond", { p_use: false }))}
        </>
      )}
      {step.act === "raise" && (
        <>
          <p className={styles.reason}>{team(lot.rtm_holder_id)?.code} wants {player.name} back. Raise once, or keep {price}. They can then match it.</p>
          <form className={styles.custom} onSubmit={(e) => { e.preventDefault(); raise(); }}>
            <label>
              <span aria-hidden="true">₹</span>
              <input type="text" inputMode="decimal" autoComplete="off" placeholder="Final price in Cr" aria-label="Your final price in crore" value={text} onChange={(e) => { setText(e.target.value); setError(null); }} />
            </label>
            <button type="submit" disabled={busy}>Raise</button>
          </form>
          <button type="button" className={styles.keep} disabled={busy} onClick={() => run("rtm_raise")}>Keep {price}</button>
        </>
      )}
      {step.act === "decide" && (
        <>
          <p className={styles.reason}>The final price for {player.name} is {price}.</p>
          {two(`Match ${price}`, () => run("rtm_decide", { p_match: true }), "Let him go", () => run("rtm_decide", { p_match: false }))}
        </>
      )}
    </div>
  );
}

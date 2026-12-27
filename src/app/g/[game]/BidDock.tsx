"use client";
import { useEffect, useRef, useState } from "react";
import { formatCr, parseCrInput } from "@/lib/money";
import { BIG_JUMP_LAKH, type BidOptions, checkAmount } from "@/lib/room/bidding";
import type { Lot } from "@/lib/room/types";
import { useAction } from "@/lib/room/useAction";
import styles from "./room.module.css";

/** Ignore taps this soon after the price moved, so nobody bids an amount they hadn't seen yet. */
const JUST_CHANGED_MS = 350;

export function BidDock({ lot, options, own, onOwn, applyResult, refresh }: {
  lot: Lot;
  options: BidOptions;
  /** The box for another amount is open. */
  own: boolean;
  onOwn: () => void;
  applyResult: (lot: Lot) => void;
  refresh: () => Promise<boolean>;
}) {
  const { run, busy, error, setError } = useAction(applyResult, refresh);
  const [text, setText] = useState("");
  const [confirming, setConfirming] = useState<number | null>(null);
  const changedAt = useRef(0);
  const quick = options.can ? options.min : null;
  useEffect(() => {
    changedAt.current = Date.now();
  }, [quick]);

  if (!options.can) {
    return (
      <div className={styles.dock}>
        {error && <p className={styles.problem} role="alert">{error}</p>}
        <p className={styles.reason} data-testid="bid-reason">{options.reason}</p>
      </div>
    );
  }

  const bid = async (lakh: number) => {
    if (await run("place_bid", { p_lot_id: lot.id, p_amount_lakh: lakh })) {
      setText("");
      setConfirming(null);
    }
  };
  const bidQuick = () => {
    if (Date.now() - changedAt.current < JUST_CHANGED_MS) return setError("The price just changed. Tap again to bid.");
    void bid(options.min);
  };
  const bidTyped = () => {
    const lakh = parseCrInput(text);
    const problem = checkAmount(lakh, options);
    if (problem) return setError(problem);
    if (lakh! >= options.min + BIG_JUMP_LAKH && confirming !== lakh) return setConfirming(lakh);
    void bid(lakh!);
  };

  return (
    <div className={styles.dock}>
      {error && <p className={styles.problem} role="alert">{error}</p>}
      <div className={styles.bidRow}>
      <button type="button" className={styles.raise} onClick={bidQuick} disabled={busy} data-testid="quick-bid">
        <span>{lot.current_lakh === null ? "Open the bidding" : `Raise +${formatCr(options.min - lot.current_lakh).slice(1)}`}</span>
        <strong>{formatCr(options.min)}</strong>
      </button>
      <button type="button" className={styles.own} aria-expanded={own} onClick={onOwn}>Own amount</button>
      </div>
      {own && <form
        className={styles.custom}
        onSubmit={(e) => {
          e.preventDefault();
          bidTyped();
        }}
      >
        <label>
          <span aria-hidden="true">₹</span>
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="Your amount in Cr"
            aria-label="Your bid in crore"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setConfirming(null);
              setError(null);
            }}
          />
        </label>
        <button type="submit" disabled={busy} data-confirm={confirming !== null}>
          {confirming !== null ? `Confirm ${formatCr(confirming)}` : "Bid"}
        </button>
      </form>}
    </div>
  );
}

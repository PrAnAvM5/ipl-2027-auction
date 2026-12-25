"use client";
import { useEffect, useState } from "react";
import own from "./manage.module.css";

/** A button that asks for a second tap, for things that are hard to take back. */
export function Twice({ label, onSure, busy, sure = "Tap again to confirm" }: { label: string; onSure: () => void; busy: boolean; sure?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(t);
  }, [armed]);
  return <button type="button" className={own.small} disabled={busy} data-armed={armed} onClick={() => (armed ? (setArmed(false), onSure()) : setArmed(true))}>{armed ? sure : label}</button>;
}

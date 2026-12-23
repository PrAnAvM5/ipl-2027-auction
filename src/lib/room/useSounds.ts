"use client";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { RoomState } from "./types";

const KEY = "ipl2027.muted";
const listeners = new Set<() => void>();
let mutedNow: boolean | null = null;

function readMuted() {
  if (mutedNow === null) {
    try {
      mutedNow = localStorage.getItem(KEY) === "1";
    } catch {
      mutedNow = false;
    }
  }
  return mutedNow;
}

/** Short tones made on the phone itself, so there is nothing to download. */
let ctx: AudioContext | null = null;
function tone(freq: number, at: number, length: number, volume: number) {
  if (!ctx || ctx.state !== "running") return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + length);
}
const SOUNDS = {
  bid: () => tone(660, 0, 0.12, 0.18),
  tick: () => tone(980, 0, 0.05, 0.12),
  sold: () => [440, 554, 659].forEach((f, i) => tone(f, i * 0.11, 0.3, 0.2)),
};

/** Plays a sound for a new bid, each of the last 5 seconds, and a sale. */
export function useSounds(state: RoomState, seconds: number | null, myId: string | null) {
  const muted = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    readMuted,
    () => false,
  );
  const before = useRef<{ lotId?: number; price: number | null; status?: string; seconds: number | null }>({ price: null, seconds: null });

  // Browsers only allow sound after the person has touched the page.
  useEffect(() => {
    const unlock = () => {
      ctx ??= new AudioContext();
      if (ctx.state !== "running") void ctx.resume();
    };
    window.addEventListener("pointerdown", unlock);
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  useEffect(() => {
    const was = before.current;
    const lot = state.lot;
    before.current = { lotId: lot?.id, price: lot?.current_lakh ?? null, status: lot?.status, seconds };
    if (muted || !lot || was.lotId !== lot.id) return;
    if (lot.status === "sold" && was.status !== "sold") SOUNDS.sold();
    else if (lot.status === "live" && (lot.current_lakh ?? 0) > (was.price ?? 0) && lot.leader_id !== myId) SOUNDS.bid();
    else if (lot.status === "live" && seconds !== null && seconds !== was.seconds && seconds >= 1 && seconds <= 5) SOUNDS.tick();
  }, [state.lot, seconds, muted, myId]);

  const toggle = useCallback(() => {
    mutedNow = !readMuted();
    try {
      localStorage.setItem(KEY, mutedNow ? "1" : "0");
    } catch {
      // Private browsing: the choice just isn't remembered.
    }
    listeners.forEach((l) => l());
  }, []);
  return { muted, toggle };
}

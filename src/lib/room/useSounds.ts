"use client";
import { useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import { DRUMS, NEXT_UP, type Note, SOLD, UNSOLD, WALK_OUT } from "./tune";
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

/** Everything is made on the phone itself, so there is nothing to download. */
let ctx: AudioContext | null = null;
let playing: GainNode | null = null;
const BEAT = 0.42;

function tone(freq: number, at: number, length: number, volume: number, type: OscillatorType = "triangle", to?: AudioNode, slideTo?: number) {
  if (!ctx || ctx.state !== "running") return;
  const t = ctx.currentTime + at;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + length);
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.012); // no click at the start
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(to ?? ctx.destination);
  osc.start(t);
  osc.stop(t + length + 0.02);
}
/** Two voices an octave apart, so small phone speakers carry it too. */
const melody = (notes: Note[], beat: number, volume: number, to?: AudioNode) => notes.forEach(([hz, at, beats]) => {
  tone(hz, at * beat, beats * beat + 0.15, volume, "sawtooth", to);
  tone(hz * 2, at * beat, beats * beat + 0.1, volume * 0.5, "triangle", to);
});
const knock = (at: number) => tone(210, at, 0.12, 0.6, "square", undefined, 70);

function hush() {
  if (ctx && playing) playing.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
  playing = null;
}
function walkOut() {
  if (!ctx) return;
  hush();
  const out = (playing = ctx.createGain());
  out.connect(ctx.destination);
  melody(WALK_OUT, BEAT, 0.16, out);
  DRUMS.low.forEach((b) => tone(150, b * BEAT, 0.2, 0.55, "sine", out, 55));
  DRUMS.high.forEach((b) => tone(420, b * BEAT, 0.07, 0.22, "square", out, 260));
}
const SOUNDS = {
  bid: () => { tone(660, 0, 0.12, 0.35); tone(990, 0.07, 0.14, 0.3); },
  tick: () => tone(980, 0, 0.06, 0.3, "square"),
  next: () => melody(NEXT_UP, 0.2, 0.16),
  sold: () => { knock(0); knock(0.16); melody(SOLD, 0.24, 0.15); },
  unsold: () => melody(UNSOLD, 0.24, 0.12),
};

/** The walk-out tune when a part of the auction opens or the sound is switched on; then a sound for a new player, a bid, each of the last 5 seconds, and a sale. */
export function useSounds(state: RoomState, seconds: number | null, myId: string | null) {
  const muted = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    readMuted,
    () => false,
  );
  const before = useRef<{ room?: string | null; lotId?: number; price: number | null; status?: string; seconds: number | null }>({ price: null, seconds: null });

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
    before.current = { room: state.open_room, lotId: lot?.id, price: lot?.current_lakh ?? null, status: lot?.status, seconds };
    if (muted) return;
    if (state.open_room && was.room === null) return walkOut();
    if (!lot) return;
    if (lot.status === "live" && was.lotId && (was.lotId !== lot.id || was.status === "queued")) return SOUNDS.next();
    if (was.lotId !== lot.id) return;
    if (lot.status === "sold" && was.status !== "sold") SOUNDS.sold();
    else if (lot.status === "unsold" && was.status !== "unsold") SOUNDS.unsold();
    else if (lot.status === "live" && (lot.current_lakh ?? 0) > (was.price ?? 0) && lot.leader_id !== myId) SOUNDS.bid();
    else if (lot.status === "live" && seconds !== null && seconds !== was.seconds && seconds >= 1 && seconds <= 5) SOUNDS.tick();
  }, [state.lot, state.open_room, seconds, muted, myId]);

  const toggle = useCallback(() => {
    mutedNow = !readMuted();
    try {
      localStorage.setItem(KEY, mutedNow ? "1" : "0");
    } catch {
      // Private browsing: the choice just isn't remembered.
    }
    listeners.forEach((l) => l());
    if (mutedNow) return hush();
    // Switched on: play the tune, so nobody has to wait for a bid to know that it works.
    ctx ??= new AudioContext();
    void ctx.resume().then(walkOut);
  }, []);
  return { muted, toggle };
}

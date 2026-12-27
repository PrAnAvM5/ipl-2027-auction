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

const FILES = { walkOut: "walk-out", bid: "bid", tick: "tick", next: "next", sold: "sold", unsold: "unsold" } as const;
type Sound = keyof typeof FILES;
let ctx: AudioContext | null = null;
let playing: { source: AudioBufferSourceNode; gain: GainNode } | null = null;
const loaded = new Map<Sound, Promise<AudioBuffer | null>>();

/** Our own recordings (scripts/sounds/make.py). Fetched once, the first time the page is touched. */
function load(sound: Sound): Promise<AudioBuffer | null> {
  const had = loaded.get(sound);
  if (had) return had;
  const wait = fetch(`/sounds/${FILES[sound]}.mp3`)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => ctx!.decodeAudioData(b))
    .catch(() => (loaded.delete(sound), null)); // tried again next time
  loaded.set(sound, wait);
  return wait;
}
/** Browsers only allow sound after the person has touched the page. */
function unlock() {
  ctx ??= new AudioContext();
  const ready = ctx.state === "running" ? Promise.resolve() : ctx.resume();
  if (!readMuted()) (Object.keys(FILES) as Sound[]).forEach((s) => void load(s));
  return ready;
}
function hush() {
  if (!ctx || !playing) return;
  playing.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
  playing.source.stop(ctx.currentTime + 0.3);
  playing = null;
}
const VOLUME: Record<Sound, number> = { walkOut: 0.9, bid: 0.7, tick: 0.5, next: 0.8, sold: 0.9, unsold: 0.7 };
async function play(sound: Sound) {
  if (!ctx) return;
  const asked = Date.now();
  const buffer = await load(sound);
  // Too late to make sense, or switched off in the meantime.
  if (!buffer || ctx.state !== "running" || readMuted() || Date.now() - asked > (sound === "walkOut" ? 5000 : 700)) return;
  if (sound !== "tick" && sound !== "bid") hush(); // one tune at a time
  const source = ctx.createBufferSource(), gain = ctx.createGain();
  source.buffer = buffer;
  gain.gain.value = VOLUME[sound];
  source.connect(gain).connect(ctx.destination);
  source.start();
  if (sound !== "tick" && sound !== "bid") playing = { source, gain };
}

/** The walk-out tune when a part of the auction opens or the sound is switched on; then a sound for a new player, a bid, each of the last 5 seconds, and a sale. */
export function useSounds(state: RoomState, seconds: number | null, myId: string | null) {
  const muted = useSyncExternalStore(
    (cb) => (listeners.add(cb), () => listeners.delete(cb)),
    readMuted,
    () => false,
  );
  const before = useRef<{ room?: string | null; lotId?: number; price: number | null; status?: string; seconds: number | null }>({ price: null, seconds: null });

  useEffect(() => {
    const touched = () => void unlock();
    window.addEventListener("pointerdown", touched);
    return () => window.removeEventListener("pointerdown", touched);
  }, []);

  useEffect(() => {
    const was = before.current;
    const lot = state.lot;
    before.current = { room: state.open_room, lotId: lot?.id, price: lot?.current_lakh ?? null, status: lot?.status, seconds };
    if (muted) return;
    if (state.open_room && was.room === null) return void play("walkOut");
    if (!lot) return;
    if (lot.status === "live" && was.lotId && (was.lotId !== lot.id || was.status === "queued")) return void play("next");
    if (was.lotId !== lot.id) return;
    if (lot.status === "sold" && was.status !== "sold") void play("sold");
    else if (lot.status === "unsold" && was.status !== "unsold") void play("unsold");
    else if (lot.status === "live" && (lot.current_lakh ?? 0) > (was.price ?? 0) && lot.leader_id !== myId) void play("bid");
    else if (lot.status === "live" && seconds !== null && seconds !== was.seconds && seconds >= 1 && seconds <= 5) void play("tick");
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
    void unlock().then(() => play("walkOut"));
  }, []);
  return { muted, toggle };
}

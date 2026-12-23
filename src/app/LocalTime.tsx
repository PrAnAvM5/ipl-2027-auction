"use client";
import { useSyncExternalStore } from "react";

const never = () => () => {};
/** A match time in the phone's own time zone. The server doesn't know it, so it sends Indian time first. */
export function LocalTime({ iso }: { iso: string }) {
  const zone = useSyncExternalStore(never, () => Intl.DateTimeFormat().resolvedOptions().timeZone, () => "Asia/Kolkata");
  return <time dateTime={iso}>{new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: zone })}</time>;
}

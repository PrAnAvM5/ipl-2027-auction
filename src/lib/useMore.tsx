"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";

const STEP = 32;
/**
 * Draws a long list a piece at a time. What is on screen comes first; the rest follows by itself as soon as the phone has
 * nothing else to do, so "find in page" finds everyone. Whoever scrolls faster than that doesn't have to wait either.
 */
export function useMore<T>(list: T[], what: string): { first: T[]; more: ReactNode } {
  const [shown, setShown] = useState({ what, n: STEP });
  const n = shown.what === what ? shown.n : STEP; // another search starts at the top again
  const end = useRef<HTMLDivElement>(null), left = list.length > n;
  useEffect(() => {
    if (!left || !end.current) return;
    const next = () => setShown({ what, n: n + STEP });
    const o = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && next(), { rootMargin: "1500px" });
    o.observe(end.current);
    // Safari has no requestIdleCallback; a short pause does the same there.
    const idle = "requestIdleCallback" in window ? requestIdleCallback(next, { timeout: 1000 }) : 0, wait = idle ? undefined : setTimeout(next, 120);
    return () => {
      o.disconnect();
      if (idle) cancelIdleCallback(idle);
      clearTimeout(wait);
    };
  }, [left, n, what]);
  return { first: list.slice(0, n), more: left ? <div ref={end} style={{ height: 1 }} aria-hidden="true" /> : null };
}

"use client";
import { type ReactNode, useEffect, useRef, useState } from "react";

const STEP = 32;
/** Draws a long list a piece at a time: the rest follows before you reach the end of what is there. */
export function useMore<T>(list: T[], what: string): { first: T[]; more: ReactNode } {
  const [shown, setShown] = useState({ what, n: STEP });
  const n = shown.what === what ? shown.n : STEP; // another search starts at the top again
  const end = useRef<HTMLDivElement>(null), left = list.length > n;
  useEffect(() => {
    if (!left || !end.current) return;
    const o = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown({ what, n: n + STEP }), { rootMargin: "1500px" });
    o.observe(end.current);
    return () => o.disconnect();
  }, [left, n, what]);
  return { first: list.slice(0, n), more: left ? <div ref={end} style={{ height: 1 }} aria-hidden="true" /> : null };
}

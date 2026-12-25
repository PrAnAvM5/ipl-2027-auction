"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Loads the page's data again when someone comes back to it, and every minute while they look at it. */
export function KeepFresh() {
  const router = useRouter();
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && router.refresh();
    const t = setInterval(again, 60_000);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", again);
    };
  }, [router]);
  return null;
}

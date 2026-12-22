"use client";

/** Shown if the room can't load at all; trying again is safe at any time. */
export default function RoomError({ reset }: { reset: () => void }) {
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "64px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
      <h1 style={{ margin: 0, fontSize: 26, letterSpacing: -0.5 }}>The auction room didn&rsquo;t load</h1>
      <p style={{ margin: 0, color: "var(--text-2)", lineHeight: 1.5 }}>
        Your bids and squad are safe. Check your connection and try again.
      </p>
      <button type="button" onClick={reset} style={{ minHeight: 52, borderRadius: 14, border: "none", background: "var(--accent)", color: "var(--on-accent)", fontWeight: 700 }}>
        Try again
      </button>
    </main>
  );
}

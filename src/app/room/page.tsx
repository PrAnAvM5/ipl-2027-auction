import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/SignOutButton";
import { franchise } from "@/lib/franchises";
import { getMe } from "@/lib/me";

export const dynamic = "force-dynamic";

/** Placeholder until step 3 builds the live room: proves who is signed in. */
export default async function RoomPage() {
  const me = await getMe();
  if (!me) redirect("/login");
  if (!me.participant) redirect("/");
  const f = franchise(me.participant.franchiseCode);

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "24px 18px", display: "flex", flexDirection: "column", gap: 18 }}>
      <header style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <span style={{ fontWeight: 700 }}>IPL 2027 Auction</span>
        <span style={{ fontSize: 12, color: "var(--muted)" }}>Auction room</span>
      </header>
      <section aria-label="Your franchise" style={{ borderRadius: 18, background: "var(--surface)", border: "1px solid var(--line)", padding: 18, display: "flex", alignItems: "center", gap: 12 }}>
        <span aria-hidden="true" style={{ width: 4, height: 32, borderRadius: 2, background: f?.colour }} />
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span data-testid="franchise" style={{ fontSize: 20, fontWeight: 700 }}>{f?.name ?? me.participant.franchiseCode}</span>
          <span style={{ fontSize: 13, color: "var(--muted)" }}>
            {me.participant.franchiseCode}
            {me.participant.isAdmin ? " · admin" : ""}
          </span>
        </div>
      </section>
      <p style={{ margin: 0, color: "var(--text-2)" }}>The live room arrives in the next step.</p>
      <SignOutButton />
    </main>
  );
}

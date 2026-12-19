import { redirect } from "next/navigation";
import { SignOutButton } from "@/components/SignOutButton";
import { getMe } from "@/lib/me";

export const dynamic = "force-dynamic";

export default async function Home() {
  const me = await getMe();
  if (!me) redirect("/login");
  if (me.participant) redirect("/room");

  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "64px 24px", display: "flex", flexDirection: "column", gap: 16 }}>
      <h1 style={{ margin: 0, fontSize: 28, letterSpacing: -0.6 }}>Not on the list</h1>
      <p style={{ margin: 0, color: "var(--text-2)", lineHeight: 1.5 }}>
        You&rsquo;re signed in as <strong>{me.email}</strong>, but that address isn&rsquo;t linked to a franchise. Ask the admin to
        add it, or sign out and use the Gmail you gave them.
      </p>
      <SignOutButton label="Use another account" />
    </main>
  );
}

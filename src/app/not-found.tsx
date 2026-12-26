import Link from "next/link";
import { connection } from "next/server";

/** Made per visit, like every page, so its scripts get the visit's own security nonce. */
export default async function NotFound() {
  await connection();
  return (
    <main style={{ maxWidth: 480, margin: "0 auto", padding: "80px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
      <h1 style={{ margin: 0, fontSize: 28 }}>This page doesn’t exist</h1>
      <p style={{ margin: 0, color: "var(--text-2)", lineHeight: 1.5 }}>The link may be old or have a typo.</p>
      <p><Link href="/" prefetch={false}>Go to the home page</Link></p>
    </main>
  );
}

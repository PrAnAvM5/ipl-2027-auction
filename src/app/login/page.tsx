import { redirect } from "next/navigation";
import { Copyright } from "@/components/Copyright";
import { Face } from "@/components/Sticker";
import { appEnv } from "@/lib/env";
import { LEAGUE_TEAMS } from "@/lib/franchises";
import { getUser } from "@/lib/me";
import { testLoginEnabled } from "@/lib/test-login";
import { GoogleButton } from "./GoogleButton";
import styles from "./login.module.css";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  auth: "Sign-in didn't complete. Please try again.",
  test: "That test team couldn't sign in. Has staging been reset since the accounts were made?",
};

/** Made-up players; the names only decide how they are drawn. */
const CARDS = [["First", "Bowler", "RCB", "₹14 Cr"], ["Third", "All-rounder", "KKR", "₹11 Cr"], ["Second", "Batter", "CSK", "₹18 Cr"]] as const;
const STEPS = [
  ["Bid", "m14 4 6 6M12 6l6 6M13 5l-5 5 6 6 5-5M10 13l-7 7M13 21h8"],
  ["Trade", "M4 8h15l-4-4M20 16H5l4 4"],
  ["Win", "M7 4h10v5a5 5 0 0 1-10 0zM7 5H4a4 4 0 0 0 4 5M17 5h3a4 4 0 0 1-4 5M12 14v4M8 20h8"],
] as const;

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getUser()) redirect("/");
  const { error } = await searchParams;
  const showTest = testLoginEnabled(appEnv(), process.env.STAGING_TEST_PASSWORD);

  return (
    <main className={styles.screen} data-page="login">
      <h1 className={styles.title}>IPL 2027<br />Auction</h1>
      <p className={styles.kicker}>Your league. Your friends. Your bids.</p>
      <div className={styles.scene} role="img" aria-label="Three player stickers, the middle one just sold">
        {CARDS.map(([name, role, code, price]) => (
          <div key={name} className={styles.card}>
            <div><Face name={name} role={role} code={code} /></div>
            <b>{price}</b>
          </div>
        ))}
        <strong className={styles.stamp} aria-hidden="true">SOLD!</strong>
      </div>
      <ul className={styles.steps}>
        {STEPS.map(([word, d]) => (
          <li key={word}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
            {word}
          </li>
        ))}
      </ul>
      <div className={styles.actions}>
        {error && ERRORS[error] && <p className={styles.error} role="alert">{ERRORS[error]}</p>}
        <GoogleButton />
        <p className={styles.note}>New here? Open your invite link first.</p>
        {showTest && (
          <form className={styles.test} action="/api/test-login" method="post" aria-label="Test teams">
            <div className={styles.testHead}><span>Staging only: sign in as a test team</span></div>
            <div className={styles.testGrid}>
              {LEAGUE_TEAMS.map((f) => (
                <button key={f.code} className={styles.team} type="submit" name="team" value={f.code}>
                  <span className={styles.chip} style={{ background: f.colour }} aria-hidden="true" />
                  {f.code}
                </button>
              ))}
            </div>
          </form>
        )}
        <Copyright />
        <p className={styles.privacy}><a href="/privacy">Privacy</a></p>
      </div>
    </main>
  );
}

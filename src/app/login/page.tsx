import { redirect } from "next/navigation";
import { CricketBall } from "@/components/CricketBall";
import { appEnv } from "@/lib/env";
import { FRANCHISES } from "@/lib/franchises";
import { getMe } from "@/lib/me";
import { testLoginEnabled } from "@/lib/test-login";
import { GoogleButton } from "./GoogleButton";
import styles from "./login.module.css";

export const dynamic = "force-dynamic";

const ERRORS: Record<string, string> = {
  auth: "Sign-in didn't complete. Please try again.",
  test: "That test team couldn't sign in. Has staging been reset since the accounts were made?",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getMe()) redirect("/");
  const { error } = await searchParams;
  const showTest = testLoginEnabled(appEnv(), process.env.STAGING_TEST_PASSWORD);

  return (
    <main className={styles.screen}>
      <CricketBall />
      <div className={styles.spacer} />
      <section className={styles.intro}>
        <p className={styles.kicker}>PRIVATE LEAGUE · 10 TEAMS</p>
        <h1 className={styles.title}>IPL 2027<br />Auction</h1>
        <p className={styles.lead}>
          Each of you runs a franchise with ₹120 Cr. Keep your retentions, fight for the rest live, then score Dream11
          points all season.
        </p>
      </section>
      <ul className={styles.facts}>
        <li><span>Purse</span><span>₹120 Cr</span></li>
        <li><span>Squad</span><span>18 to 25, max 8 overseas</span></li>
        <li><span>Auction</span><span>Live bids, RTM, 20s timer</span></li>
      </ul>
      <div className={styles.actions}>
        {error && ERRORS[error] && <p className={styles.error} role="alert">{ERRORS[error]}</p>}
        <GoogleButton />
        <p className={styles.note}>Use the Gmail address you gave the admin.</p>
        {showTest && (
          <form className={styles.test} action="/api/test-login" method="post" aria-label="Test teams">
            <div className={styles.testHead}><span>Staging only: sign in as a test team</span></div>
            <div className={styles.testGrid}>
              {FRANCHISES.map((f) => (
                <button key={f.code} className={styles.team} type="submit" name="team" value={f.code}>
                  <span className={styles.chip} style={{ background: f.colour }} aria-hidden="true" />
                  {f.code}
                </button>
              ))}
            </div>
          </form>
        )}
      </div>
    </main>
  );
}

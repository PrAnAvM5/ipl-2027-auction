import { redirect } from "next/navigation";
import { Copyright } from "@/components/Copyright";
import { CricketBall } from "@/components/CricketBall";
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

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getUser()) redirect("/");
  const { error } = await searchParams;
  const showTest = testLoginEnabled(appEnv(), process.env.STAGING_TEST_PASSWORD);

  return (
    <main className={styles.screen}>
      <CricketBall />
      <div className={styles.spacer} />
      <section className={styles.intro}>
        <p className={styles.kicker}>PRIVATE FANTASY LEAGUES</p>
        <h1 className={styles.title}>IPL 2027<br />Auction</h1>
        <p className={styles.lead}>
          Buy your squad in a live auction with friends, then score with every run and wicket of the IPL. The squad with the
          most Dream11 points after the final wins.
        </p>
      </section>
      <ul className={styles.facts}>
        <li><span>Auctions</span><span>Marquee and main, live</span></li>
        <li><span>Scoring</span><span>Dream11 points, every player</span></li>
        <li><span>Mini Auction</span><span>Midway through the season</span></li>
      </ul>
      <div className={styles.actions}>
        {error && ERRORS[error] && <p className={styles.error} role="alert">{ERRORS[error]}</p>}
        <GoogleButton />
        <p className={styles.note}>New here? Open the invite link from your admin first. <a href="/privacy">Privacy</a></p>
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
      </div>
    </main>
  );
}

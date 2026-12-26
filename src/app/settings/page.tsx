import Link from "next/link";
import { redirect } from "next/navigation";
import { Copyright } from "@/components/Copyright";
import { Signature } from "@/components/Signature";
import { SignOutButton } from "@/components/SignOutButton";
import type { HomeState } from "@/lib/game";
import { getUser } from "@/lib/me";
import { supabaseServer } from "@/lib/supabase/server";
import { DeleteAccount } from "./DeleteAccount";
import { Backups } from "./Backups";
import { Review } from "./Review";
import styles from "./settings.module.css";

export const dynamic = "force-dynamic";

/** Your own account, the same in every game. A game's settings are under Manage. */
export default async function Settings() {
  const user = await getUser();
  if (!user) redirect("/login");
  const { data, error } = await (await supabaseServer()).rpc("home");
  if (error || !data) throw new Error(`home failed: ${error?.message ?? "no data"}`);
  return (
    <main className={styles.screen}>
      <Link href="/" prefetch={false} className={styles.link}>Back to your games</Link>
      <h1>Settings</h1>
      <section className={styles.part} aria-label="Your account">
        <h2>Your account</h2>
        <p>Signed in as {user.email}</p>
        <SignOutButton />
      </section>
      <section className={styles.part} aria-label="Reviews">
        <h2>{(data as HomeState).is_owner ? "Reviews" : "Rate the app"}</h2>
        <Review isOwner={(data as HomeState).is_owner} />
      </section>
      {(data as HomeState).is_owner && (
        <section className={styles.part} aria-label="Backups">
          <h2>Backups</h2>
          <Backups />
        </section>
      )}
      <section className={styles.part} aria-label="Privacy">
        <h2>Privacy</h2>
        <Link href="/privacy" prefetch={false} className={styles.link}>What the app keeps about you</Link>
      </section>
      <div className={styles.part}>
        <h2>Delete account</h2>
        {(data as HomeState).is_owner ? <p>You run this app, so your account can’t be deleted here.</p> : <DeleteAccount />}
      </div>
      <div>
        <Signature />
        <Copyright />
      </div>
    </main>
  );
}

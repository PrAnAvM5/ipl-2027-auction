import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { BotsView } from "@/lib/bots";
import { getUser } from "@/lib/me";
import { supabaseServer } from "@/lib/supabase/server";
import { Bots } from "./Bots";
import styles from "./bots.module.css";

export const dynamic = "force-dynamic";

/** Games that bots play, to find bugs. For the owner, on staging; elsewhere this page doesn't exist. */
export default async function BotsPage() {
  if (!(await getUser())) redirect("/login");
  const { data, error } = await (await supabaseServer()).rpc("bots_view");
  if (error) notFound();
  return (
    <main className={styles.screen} data-page="bots">
      <Link href="/" prefetch={false} className={styles.back}>Back to your games</Link>
      <h1>Bot matches</h1>
      <p className={styles.intro}>Bots play whole games while you watch. After every player and every match all purses, squads and points are added up again. Whatever doesn’t fit is in the report.</p>
      <Bots first={data as BotsView} version={process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? process.env.NEXT_PUBLIC_APP_VERSION ?? "local"} />
    </main>
  );
}

import Link from "next/link";
import { redirect } from "next/navigation";
import type { Colour } from "@/lib/game";
import { getUser } from "@/lib/me";
import { supabaseServer } from "@/lib/supabase/server";
import styles from "../../home.module.css";
import { JoinForm } from "./JoinForm";

export const dynamic = "force-dynamic";

export interface Invite {
  game_id: number;
  name: string;
  colour: Colour;
  member: boolean;
  asked: string | null;
  free: string[];
}

export default async function JoinPage({ params }: { params: Promise<{ code: string }> }) {
  const user = await getUser();
  if (!user) redirect("/login");
  const { code } = await params;
  const { data, error } = await (await supabaseServer()).rpc("invite_info", { p_code: code });
  if (error) throw new Error(`invite_info failed: ${error.message}`);
  const invite = data as Invite | null;
  if (invite?.member) redirect(`/g/${invite.game_id}`);
  return (
    <main className={`${styles.screen} ${styles.join}`} data-colour={invite?.colour} data-page="join">
      {invite ? <JoinForm code={code} invite={invite} email={user.email ?? ""} /> : (
        <>
          <h1>This invite link doesn’t work any more</h1>
          <p>The admin may have made a new one. Ask them for the latest link.</p>
          <p><Link href="/" prefetch={false}>Go to the home page</Link></p>
        </>
      )}
    </main>
  );
}

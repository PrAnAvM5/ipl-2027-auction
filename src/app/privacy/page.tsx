import type { Metadata } from "next";
import Link from "next/link";
import { Copyright } from "@/components/Copyright";
import styles from "./privacy.module.css";

export const dynamic = "force-dynamic"; // each visit gets its own security nonce
export const metadata: Metadata = { title: "Privacy, IPL 2027 Auction" };

/** Plain words about what the app keeps. Linked from sign-in, and required by Google. Keep it true when the app changes. */
export default function Privacy() {
  return (
    <main className={styles.screen}>
      <p><Link href="/">IPL 2027 Auction</Link></p>
      <h1>Privacy</h1>
      <p>IPL 2027 Auction is a free, private fantasy league for friends. It keeps only what the game needs. Last changed on 28 December 2026.</p>

      <h2>What we keep</h2>
      <ul>
        <li>From Google, when you sign in: your email address, your name and the link to your profile picture. We never see your password, and we can’t read your mail, contacts or files.</li>
        <li>The name you type when you ask to join a game.</li>
        <li>What you do in the game: your team, bids, squad, trades and chat messages. Messages between two teams are deleted after 30 days.</li>
        <li>While you have a game open, the others in it see a green dot at your team. This isn’t stored: it is gone when you leave.</li>
        <li>Your review of the app, if you leave one. Only the person who runs the app sees it, with your email address, and it is deleted with your account.</li>
      </ul>

      <h2>What we use it for</h2>
      <p>To sign you in, give you the right team and run the game. There are no ads or tracking, and we don’t sell your data.</p>

      <h2>Who can see it</h2>
      <ul>
        <li>The admins of your game see your email address when you ask to join. The person who runs the app can see everything stored in it.</li>
        <li>Other players in your game see your name, team, bids and messages to everyone, not your email address. A chat between two teams is shown in the app only to those two.</li>
        <li>Supabase stores the data and Vercel runs the website, both in Mumbai, India. Like any website host, they may briefly log technical details such as your IP address.</li>
      </ul>

      <h2>Cookies</h2>
      <p>We only use cookies that keep you signed in and bring you back to your invite link. Your phone also remembers small choices, such as whether sounds are on.</p>

      <h2>How long, and how to delete it</h2>
      <p>We keep your data while you have an account. To remove it, tap “Delete my account” in Settings, which opens from the home page. Your email address, name and sign-in are deleted at once. Your team’s squad, bids and messages to everyone stay in the game, shown under the team and no longer under your name. Your chats with single teams are deleted.</p>
      <p>Every night the app can make an encrypted backup, which only the person who runs it can open. It holds what is listed above except chats between two teams, and is deleted after 30 days.</p>

      <h2>Questions</h2>
      <p>Ask the admin who invited you, or write to the support email shown on Google’s sign-in screen.</p>
      <Copyright />
    </main>
  );
}

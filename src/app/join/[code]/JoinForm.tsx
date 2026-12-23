"use client";
import Link from "next/link";
import { useState } from "react";
import { franchise } from "@/lib/franchises";
import { supabaseBrowser } from "@/lib/supabase/browser";
import type { Invite } from "./page";

const ERRORS: Record<string, string> = {
  team_taken: "Someone just took that team. Pick another one.",
  invite_closed: "This invite link was just closed. Ask the admin for a new one.",
  already_in_game: "You’re already in this game.",
};

export function JoinForm({ code, invite, email }: { code: string; invite: Invite; email: string }) {
  const [asked, setAsked] = useState(invite.asked);
  const [name, setName] = useState("");
  const [team, setTeam] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (asked)
    return (
      <>
        <h1>You asked to join {invite.name}</h1>
        <p>You picked {franchise(asked)?.name}. An admin has to say yes, and then the game shows up on your home page.</p>
        <p><Link href="/" prefetch={false}>Go to the home page</Link></p>
      </>
    );
  if (!invite.free.length)
    return (
      <>
        <h1>{invite.name} is full</h1>
        <p>Every team already has someone. Ask the admin if that’s a surprise.</p>
      </>
    );
  return (
    <>
      <h1>Join {invite.name}</h1>
      <p>Pick your team. The admin sees your name and {email}, and lets you in.</p>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return setError("Type your name, so the admin knows who you are.");
        if (!team) return setError("Pick a team.");
        setBusy(true);
        const { error } = await supabaseBrowser().rpc("ask_to_join", { p_code: code, p_team: team, p_name: name });
        setBusy(false);
        if (error) return setError(ERRORS[error.message] ?? "That didn’t go through. Check your connection and try again.");
        setAsked(team);
      }}>
        <label>Your name<input value={name} maxLength={30} autoComplete="given-name" onChange={(e) => { setName(e.target.value); setError(null); }} /></label>
        <label>Your team
          <select value={team} onChange={(e) => { setTeam(e.target.value); setError(null); }}>
            <option value="">Choose a team</option>
            {invite.free.map((c) => <option key={c} value={c}>{franchise(c)?.name}</option>)}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy}>{busy ? "Asking…" : "Ask to join"}</button>
      </form>
    </>
  );
}

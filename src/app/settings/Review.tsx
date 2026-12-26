"use client";
import { useState } from "react";
import { useRpc } from "@/lib/season/useRpc";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { fullTime } from "@/lib/when";
import styles from "./settings.module.css";

interface Reviews {
  mine: { stars: number; body: string } | null;
  all: { stars: number; body: string; email: string; updated_at: string }[] | null;
}

/** Rate the app. Whoever runs it sees everyone's review here instead. */
export function Review({ isOwner }: { isOwner: boolean }) {
  const { data, state } = useRpc<Reviews>("reviews", {});
  if (!data) return <p>{state === "failed" ? "Couldn’t load this. Reload the page to try again." : "Loading…"}</p>;
  if (!isOwner) return <Form mine={data.mine} />;
  const all = data.all ?? [];
  if (!all.length) return <p>No reviews yet. Your friends can leave one in their own Settings.</p>;
  return (
    <>
      <p>{(all.reduce((n, r) => n + r.stars, 0) / all.length).toFixed(1)} out of 5, from {all.length} review{all.length === 1 ? "" : "s"}</p>
      <ul className={styles.reviews}>
        {all.map((r) => (
          <li key={r.email}>
            <b role="img" aria-label={`${r.stars} of 5 stars`}>{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</b>
            {r.body && <span>{r.body}</span>}
            <small>{r.email}, {fullTime(r.updated_at)}</small>
          </li>
        ))}
      </ul>
    </>
  );
}

function Form({ mine }: { mine: Reviews["mine"] }) {
  const [stars, setStars] = useState(mine?.stars ?? 0);
  const [body, setBody] = useState(mine?.body ?? "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(!!mine);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <form className={styles.review} onSubmit={async (e) => {
      e.preventDefault();
      if (!stars) return setNote({ ok: false, text: "Tap a star first." });
      setBusy(true);
      const { error } = await supabaseBrowser().rpc("save_review", { p_stars: stars, p_body: body });
      setBusy(false);
      if (!error) setSent(true);
      setNote(error ? { ok: false, text: "Not sent. Check your connection and try again." } : { ok: true, text: "Thank you! You can change it here any time." });
    }}>
      <fieldset>
        <legend>Your stars</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label key={n} data-on={n <= stars}>
            <input type="radio" name="stars" value={n} checked={stars === n} onChange={() => { setStars(n); setNote(null); }} aria-label={`${n} star${n === 1 ? "" : "s"}`} />
            <span aria-hidden="true">★</span>
          </label>
        ))}
      </fieldset>
      <label>Anything to add?
        <textarea rows={3} maxLength={500} value={body} onChange={(e) => { setBody(e.target.value); setNote(null); }} placeholder="What works, what doesn’t" />
      </label>
      <p>Only Pranav sees this, with your email address.</p>
      {note && <p role={note.ok ? "status" : "alert"}>{note.text}</p>}
      <button type="submit" disabled={busy}>{busy ? "Sending…" : sent ? "Update my review" : "Send my review"}</button>
    </form>
  );
}

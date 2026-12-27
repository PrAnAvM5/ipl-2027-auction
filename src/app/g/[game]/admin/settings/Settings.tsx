"use client";
import { useState } from "react";
import { COLOURS } from "@/lib/game";
import { matchPlayer } from "@/lib/results";
import type { ListedPlayer } from "@/lib/room/players";
import { Section } from "../Manage";
import { Twice } from "../Twice";
import type { AdminGame } from "../types";
import { type Run, useAdminGame } from "../useAdmin";
import styles from "../admin.module.css";
import own from "../manage.module.css";

/** Things that already have a sensible default. */
export function Settings({ initial, rulebook, players }: { initial: AdminGame; rulebook: string; players: ListedPlayer[] }) {
  const { g, list, run, busy, note } = useAdminGame(initial, players);
  const [name, setName] = useState(g.name);
  const [colour, setColour] = useState(g.colour);
  const [rules, setRules] = useState(rulebook);
  return (
    <main className={styles.screen}>
      <h1>Game settings</h1>
      {note && <p className={note.ok ? styles.done : styles.error} role="status">{note.text}</p>}
      <Section title="Name and colour">
        <label className={own.field}>Name<input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
        <div className={own.colours} role="group" aria-label="Colour">
          {COLOURS.map((c) => <button key={c} type="button" data-colour={c} aria-pressed={colour === c} aria-label={c} onClick={() => setColour(c)} />)}
        </div>
        <p>The colour of this game’s card on the home page, so everyone can tell the games apart.</p>
        <button type="button" disabled={busy || !name.trim() || (name === g.name && colour === g.colour)} onClick={async () => {
          if (await run("admin_update_game", { p_name: name, p_colour: colour })) window.location.reload();
        }}>Save</button>
      </Section>
      <Marquee key={g.marquee.length} g={g} run={run} busy={busy} players={list} />
      <Section title="Rulebook">
        <p>Start a line with ## for a heading, or with a dash for a list.</p>
        <textarea rows={12} value={rules} maxLength={20000} onChange={(e) => setRules(e.target.value)} aria-label="Rulebook text" className={own.rules} />
        <button type="button" disabled={busy || rules === rulebook} onClick={() => run("admin_save_rulebook", { p_text: rules }, "Rulebook saved.")}>Save the rulebook</button>
        <Twice busy={busy} label="Go back to the standard rulebook" onSure={async () => { if (await run("admin_save_rulebook", { p_text: "" })) window.location.reload(); }} />
      </Section>
      {g.is_owner && <DeleteGame g={g} run={run} busy={busy} />}
    </main>
  );
}

/** For good, so it asks for the name. */
function DeleteGame({ g, run, busy }: { g: AdminGame; run: Run; busy: boolean }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  if (!open) return <Section title="Delete this game"><button type="button" className={own.small} onClick={() => setOpen(true)}>Delete {g.name}</button></Section>;
  return (
    <Section title="Delete this game">
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await run("owner_delete_game", { p_game: g.id, p_name: text })) window.location.replace("/");
      }}>
        <p>Every squad, trade, chat and point of {g.name} goes for everyone in it, and it can’t be undone. Your other games stay.</p>
        <label className={own.field}>Type {g.name} to confirm<input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" /></label>
        <div className={own.row}>
          <button type="submit" data-armed="true" disabled={busy || text.trim().toLowerCase() !== g.name.trim().toLowerCase()}>Delete for good</button>
          <button type="button" className={own.small} onClick={() => setOpen(false)}>Keep it</button>
        </div>
      </form>
    </Section>
  );
}

function Marquee({ g, run, busy, players }: { g: AdminGame; run: Run; busy: boolean; players: ListedPlayer[] }) {
  const now = players.filter((p) => g.marquee.includes(p.id)).map((p) => p.name).sort().join("\n");
  const [text, setText] = useState(now);
  const lines = text.split(/[\n,;]/).map((x) => x.replace(/^[\s\d.)•-]+/, "").trim()).filter(Boolean);
  const found = lines.map((typed) => ({ typed, m: matchPlayer(typed, players) }));
  const bad = found.filter((x) => !("player" in x.m));
  const ids = [...new Set(found.flatMap((x) => ("player" in x.m ? [x.m.player.id] : [])))];
  return (
    <Section title="Marquee list" id="marquee">
      <p>These {g.marquee.length} players are in the marquee set, which is played first. Everyone else is in the main sets. Retained players are left out by themselves.</p>
      <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} aria-label="Marquee players" />
      {bad.length > 0 && (
        <ul className={own.bad}>
          {bad.map((x) => <li key={x.typed}><b>{x.typed}</b> isn’t in the IPL 2027 list.{"near" in x.m && x.m.near.length ? ` Did you mean ${x.m.near.join(" or ")}?` : ""}</li>)}
        </ul>
      )}
      <button type="button" disabled={busy || !!bad.length || !ids.length || text === now} onClick={() => run("admin_set_marquee", { p_players: ids }, `The marquee list has ${ids.length} players.`)}>Save the marquee list</button>
    </Section>
  );
}

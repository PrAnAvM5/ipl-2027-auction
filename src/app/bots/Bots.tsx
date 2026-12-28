"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/Sticker";
import { type BotLine, type BotRun, type BotSetup, type BotsView, busy, explainBots, GOALS, type Goal, problem, report, statusText, STYLES } from "@/lib/bots";
import { FRANCHISES } from "@/lib/franchises";
import { supabaseBrowser } from "@/lib/supabase/browser";
import styles from "./bots.module.css";

const SPEEDS = [["fast", "Fast"], ["normal", "Like people"], ["slow", "Slow"]] as const;
const SLIDERS = [["spend", "How freely they spend", "Careful", "Wild"], ["chance", "How random they are", "Predictable", "Chaos"], ["mischief", "How often they try forbidden things", "Never", "All the time"]] as const;

async function start(body: object): Promise<string | null> {
  const r = await fetch("/api/bots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (r?.ok) return null;
  const { error, note } = ((await r?.json().catch(() => null)) ?? {}) as { error?: string; note?: string };
  return error === "no_key" ? "no_key" : note ?? explainBots(error);
}

export function Bots({ first, version }: { first: BotsView; version: string }) {
  const [view, setView] = useState(first);
  const [error, setError] = useState<string | null>(null);
  const read = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("bots_view");
    if (data) setView(data as BotsView);
  }, []);
  const playing = view.runs.some((r) => busy(r.status));
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void read(), playing ? 5_000 : 30_000);
    return () => clearInterval(t);
  }, [playing, read]);
  const act = async (fn: string, args: object) => {
    setError(null);
    const { error } = await supabaseBrowser().rpc(fn, args);
    if (error) setError(explainBots(error.message));
    await read();
  };
  const go = async (body: object) => {
    setError(null);
    const e = await start(body);
    setError(e);
    await read();
    return !e;
  };
  return (
    <>
      {error === "no_key" ? <Key /> : error && <p className={styles.problem} role="alert">{error}</p>}
      <Setup playing={playing} onStart={(setup) => go({ setup })} />
      {view.runs.length > 0 && (
        <section aria-label="Runs" className={styles.runs}>
          <h2>Runs</h2>
          {view.runs.map((r) => <Run key={r.id} r={r} version={version} playing={playing} act={act} go={go} />)}
        </section>
      )}
    </>
  );
}

function Key() {
  return (
    <section className={styles.part} role="alert">
      <h2>One key is missing</h2>
      <p>The site needs a key to start bots on GitHub. You add it once, in Vercel:</p>
      <ol>
        <li>On GitHub: Settings, Developer settings, Fine-grained tokens, Generate new token.</li>
        <li>Repository access: only <b>ipl-2027-auction</b>. Permissions: <b>Actions, Read and write</b>. Nothing else.</li>
        <li>On Vercel: this project, Settings, Environment Variables. Name <b>BOTS_KEY</b>, value the token, only for <b>Preview</b>.</li>
        <li>It works after the next deploy to staging.</li>
      </ol>
      <p>Never paste the key in a chat.</p>
    </section>
  );
}

function Setup({ playing, onStart }: { playing: boolean; onStart: (s: BotSetup) => Promise<boolean> }) {
  const [s, setS] = useState<BotSetup>({
    games: 1, me: null, teams: FRANCHISES.filter((f) => f.code !== "DC" && f.code !== "MI").map((f) => ({ code: f.code, style: "random" })),
    spend: 50, chance: 50, mischief: 25, speed: "fast", until: "season", season: 2026, seed: null,
  });
  const [sending, setSending] = useState(false);
  const set = (x: Partial<BotSetup>) => setS({ ...s, ...x });
  const pick = (code: string, v: string) => set({
    teams: v === "" ? s.teams.filter((t) => t.code !== code) : FRANCHISES.flatMap((f) => { const had = s.teams.find((t) => t.code === f.code); return f.code === code ? [{ code, style: v === "me" ? "random" : v }] : had ? [had] : []; }),
    me: v === "me" ? code : s.me === code ? null : s.me,
  });
  const wrong = problem(s);
  return (
    <form className={styles.part} aria-label="New bot match" onSubmit={async (e) => { e.preventDefault(); setSending(true); await onStart(s); setSending(false); }}>
      <h2>New bot match</h2>
      <fieldset><legend>Teams</legend>
        <ul className={styles.teams}>
          {FRANCHISES.map((f) => {
            const t = s.teams.find((x) => x.code === f.code), v = s.me === f.code ? "me" : t?.style ?? "";
            return (
              <li key={f.code} data-off={!t || undefined}>
                <Badge code={f.code} size={38} />
                <select value={v} aria-label={f.name} onChange={(e) => pick(f.code, e.target.value)}>
                  <option value="">Not playing</option>
                  <option value="me">I play this team</option>
                  {STYLES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}
                </select>
              </li>
            );
          })}
        </ul>
        {s.me && <p className={styles.hint}>You are {s.me}{s.games > 1 ? " in the first game; in the others a bot has your team" : ""}. The bots wait until you have chosen whom you keep.</p>}
      </fieldset>
      <Choice name="How far they play"><select value={s.until} onChange={(e) => set({ until: e.target.value as Goal })} aria-label="How far they play">{GOALS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Choice>
      <Choice name="Match results from"><select value={s.season} onChange={(e) => set({ season: Number(e.target.value) })} aria-label="Match results from"><option value={2026}>IPL 2026</option><option value={2025}>IPL 2025</option></select></Choice>
      <Pills name="Games at the same time" value={s.games} list={[[1, "1"], [2, "2"], [3, "3"], [4, "4"]]} onPick={(games) => set({ games })} />
      <Pills name="Speed" value={s.speed} list={SPEEDS} onPick={(speed) => set({ speed })} />
      {SLIDERS.map(([k, name, low, high]) => (
        <label key={k} className={styles.slider}>{name}
          <input type="range" min={0} max={100} step={5} value={s[k]} onChange={(e) => set({ [k]: Number(e.target.value) })} />
          <span><small>{low}</small><b>{s[k]}</b><small>{high}</small></span>
        </label>
      ))}
      <label className={styles.seed}>Seed, to repeat the same choices (optional)
        <input inputMode="numeric" pattern="\d{1,8}" value={s.seed ?? ""} placeholder="Random" onChange={(e) => set({ seed: /^\d{1,8}$/.test(e.target.value) ? Number(e.target.value) : null })} />
      </label>
      {wrong && <p className={styles.problem}>{wrong}</p>}
      <button type="submit" className={styles.go} disabled={!!wrong || sending || playing}>{sending ? "Starting…" : playing ? "Bots are playing" : "Start the bots"}</button>
    </form>
  );
}
const Choice = ({ name, children }: { name: string; children: React.ReactNode }) => <div className={styles.choice}><span aria-hidden="true">{name}</span>{children}</div>;
function Pills<T extends string | number>({ name, value, list, onPick }: { name: string; value: T; list: readonly (readonly [T, string])[]; onPick: (v: T) => void }) {
  return <div className={styles.choice}><span aria-hidden="true">{name}</span><div role="group" aria-label={name} className={styles.pills}>{list.map(([k, n]) => <button key={k} type="button" aria-pressed={k === value} onClick={() => onPick(k)}>{n}</button>)}</div></div>;
}

function Run({ r, version, playing, act, go }: { r: BotRun; version: string; playing: boolean; act: (fn: string, args: object) => Promise<void>; go: (b: object) => Promise<boolean> }) {
  const router = useRouter();
  const [log, setLog] = useState<BotLine[] | null>(null);
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sure, setSure] = useState(false);
  const [until, setUntil] = useState<Goal>("season");
  const on = busy(r.status);
  const read = useCallback(async () => {
    const { data } = await supabaseBrowser().rpc("bots_log", { p_run: r.id });
    if (data) setLog(data as BotLine[]);
    return (data ?? []) as BotLine[];
  }, [r.id]);
  useEffect(() => { if (open) void supabaseBrowser().rpc("bots_log", { p_run: r.id }).then(({ data }: { data: BotLine[] | null }) => data && setLog(data)); }, [open, r.last, r.id]);
  const copy = async () => {
    const text = report(r, await read(), version);
    try { await navigator.clipboard.writeText(text); } catch { const t = document.createElement("textarea"); t.value = text; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); }
    setCopied(true); setTimeout(() => setCopied(false), 2500);
  };
  const later = GOALS.filter(([k]) => GOALS.findIndex(([x]) => x === k) > GOALS.findIndex(([x]) => x === r.until));
  const next = later.some(([k]) => k === until) ? until : later[0]?.[0];
  return (
    <article className={styles.run} aria-label={`Run ${r.id}`}>
      <header><h3>Run {r.id}</h3><em data-is={r.bugs ? "bug" : on ? "on" : "ok"}>{r.bugs ? `${r.bugs} bug${r.bugs === 1 ? "" : "s"}` : on ? "No bugs so far" : "No bugs"}</em></header>
      <p><b>{statusText(r)}</b>{r.last && <small>{r.last}</small>}</p>
      <ul className={styles.watch}>{r.games.map((g) => <li key={g.id}><a href={`/g/${g.id}${on ? "#auction" : ""}`}>{on ? "Watch" : "Open"} {g.name}{g.matches > 0 && <small>{g.done} of {g.matches} matches</small>}</a></li>)}</ul>
      <div className={styles.buttons}>
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide report" : "Report"}</button>
        <button type="button" onClick={copy}>{copied ? "Copied" : "Copy report"}</button>
        {on && !r.stop && <button type="button" onClick={() => act("bots_stop", { p_run: r.id })}>Stop</button>}
        {!on && <button type="button" data-sure={sure || undefined} onClick={async () => { if (!sure) return setSure(true); setSure(false); await act("bots_delete", { p_run: r.id }); router.refresh(); }}>{sure ? "Tap again to delete" : "Delete"}</button>}
      </div>
      {!on && next && r.games.length > 0 && r.games.every((g) => !g.done) && (
        <div className={styles.more}>
          <select value={next} onChange={(e) => setUntil(e.target.value as Goal)} aria-label="Play on until">{later.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
          <button type="button" disabled={playing} onClick={() => go({ run: r.id, until: next })}>Play on</button>
        </div>
      )}
      {open && (log ? (
        <ul className={styles.log} aria-label="Report">
          {[...log].reverse().map((l) => <li key={l.id} data-level={l.level}><time>{new Date(l.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</time><span>{r.games.length > 1 && l.game && <b>{l.game} </b>}{l.level === "bug" && <b>Bug. </b>}{l.body}</span></li>)}
        </ul>
      ) : <p>Loading…</p>)}
    </article>
  );
}

// Shared by the stress tests: the bots, their phones, and the numbers. Staging only.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key, DB_URL: db, GITHUB_STEP_SUMMARY: summary } = process.env;
if (!url || !key || !db) throw new Error("SUPABASE_URL, SUPABASE_ANON_KEY and DB_URL are needed");
if (db.includes("wixkzukpcdazuaocyfyn")) throw new Error("Never on the live site.");

export const password = randomBytes(24).toString("hex");
export const psql = (...a: string[]) => execFileSync("psql", [db, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", ...a], { encoding: "utf8", env: { ...process.env, BOT_PASSWORD: password } }).trim();
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const rand = (n: number) => Math.floor(Math.random() * n);
export const say = (line = "") => { console.log(line); if (summary) appendFileSync(summary, line + "\n"); };
export const stat = (a: number[]) => {
  const s = [...a].sort((x, y) => x - y), at = (q: number) => Math.round(s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0);
  return { n: a.length, mid: at(0.5), p95: at(0.95), max: at(1) };
};
export const show = (a: number[]) => { const x = stat(a); return `${x.mid} ms | ${x.p95} ms | ${x.max} ms`; };
let bad = 0;
export const check = (ok: boolean, what: string) => { say(`- ${ok ? "OK" : "**FAILED**"}: ${what}`); if (!ok) bad++; };

export interface Lot { id: number; status: string; current_lakh: number | null; base_lakh: number; leader_id: string | null; rtm_holder_id: string | null; version: number; player_id: number }
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- each call answers something else
export type Answer = { data: any; error: { message: string } | null; ms: number };
export class Bot {
  constructor(readonly code: string, readonly token: string) {}
  id: Record<number, string> = {};
  async rpc(game: number, fn: string, args: object = {}): Promise<Answer> {
    const t = performance.now();
    try {
      const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: "POST", signal: AbortSignal.timeout(20_000), body: JSON.stringify(args),
        headers: { apikey: key!, Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", "x-game": String(game) } });
      const text = await r.text(), body = text ? JSON.parse(text) : null;
      return { data: r.ok ? body : null, error: r.ok ? null : { message: body?.message ?? `HTTP ${r.status}` }, ms: performance.now() - t };
    } catch (e) { return { data: null, error: { message: `network: ${(e as Error).name}` }, ms: performance.now() - t }; }
  }
  async must(game: number, fn: string, args: object = {}) {
    const r = await this.rpc(game, fn, args);
    if (r.error) throw new Error(`${this.code} ${fn}: ${r.error.message}`);
    return r.data;
  }
}
/** One phone: a live connection of its own that notes when each version of a lot arrives. */
export class Phone {
  seen = new Map<string, number>();
  room: number[] = []; // when it was told that something else in the game changed
  constructor(readonly client: SupabaseClient) {}
  static async open(bot: Bot, game: number, hear?: (l: Lot) => void, team?: string): Promise<Phone> {
    const client = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
    await client.realtime.setAuth(bot.token);
    const phone = new Phone(client);
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error("no live connection in 15 s")), 15_000);
      client.channel(`auction:${game}`, { config: { private: true } })
        .on("broadcast", { event: "lot" }, ({ payload }: { payload: Lot }) => { const k = `${payload.id}:${payload.version}`; if (!phone.seen.has(k)) phone.seen.set(k, performance.now()); hear?.(payload); })
        .on("broadcast", { event: "chat" }, () => phone.room.push(performance.now()))
        .on("broadcast", { event: "room" }, () => phone.room.push(performance.now()))
        .subscribe((s: string, e?: Error) => { if (s === "SUBSCRIBED") { clearTimeout(t); ok(); } else if (s === "CHANNEL_ERROR") { clearTimeout(t); no(e ?? new Error(s)); } });
    });
    if (team) await new Promise<void>((ok, no) => {
      const t = setTimeout(() => no(new Error("no private connection in 15 s")), 15_000);
      client.channel(`team:${team}`, { config: { private: true } }).on("broadcast", { event: "chat" }, () => phone.room.push(performance.now()))
        .subscribe((s: string, e?: Error) => { console.log("private channel:", s, e?.message ?? ""); if (s === "SUBSCRIBED") { clearTimeout(t); ok(); } });
    });
    return phone;
  }
  close = () => this.client.realtime.disconnect();
}
export const dbTime = (fn: string) => { try { const [c, t, m] = psql("-c", `select coalesce(sum(calls),0), coalesce(sum(total_exec_time),0), coalesce(max(max_exec_time),0) from extensions.pg_stat_statements where query ilike '%"${fn}"%'`).split("|").map(Number); return { c, t, m }; } catch { return null; } };
export const step = (l: Lot) => (l.current_lakh === null ? l.base_lakh : l.current_lakh + (l.current_lakh < 100 ? 10 : l.current_lakh < 400 ? 25 : 50));
export const finish = () => { say(bad ? `**${bad} checks failed.**` : "**All checks passed.**"); process.exit(bad ? 1 : 0); };
/** Signs all ten bots in and looks up who they are in these games. The first one, CSK, is the host. */
export async function signIn(games: number[]): Promise<Bot[]> {
  const bots: Bot[] = [];
  for (const code of ["CSK", ...psql("-c", "select code from franchises where code <> 'CSK' order by 1").split("\n")]) {
    const { data, error } = await createClient(url!, key!, { auth: { persistSession: false } }).auth.signInWithPassword({ email: `${code.toLowerCase()}@bots.ipl2027.test`, password });
    if (error) throw error;
    bots.push(new Bot(code, data.session.access_token));
  }
  for (const g of games) for (const row of psql("-c", `select franchise_code, id from participants where game_id = ${g}`).split("\n")) { const [c, id] = row.split("|"); bots.find((b) => b.code === c)!.id[g] = id; }
  return bots;
}

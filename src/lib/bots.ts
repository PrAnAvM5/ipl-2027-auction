/** Bot matches: what the owner can choose, and the report he can copy. Staging only; the database checks that. */
export const STYLES = [
  ["random", "Surprise me"], ["steady", "Steady"], ["stars", "Goes for stars"], ["bargains", "Waits for bargains"], ["everyone", "Bids on everyone"],
  ["young", "Loves young players"], ["early", "Spends early"], ["busy", "Often busy elsewhere"],
] as const;
export const GOALS = [
  ["retentions", "Retentions only"], ["marquee", "The marquee set"], ["auction", "The whole auction"], ["trades", "Auction and trades"],
  ["season", "Auction, then I process matches"], ["all", "The whole season by itself"],
] as const;
export type Goal = (typeof GOALS)[number][0];
export interface BotSetup {
  games: number; me: string | null; teams: { code: string; style: string }[];
  spend: number; chance: number; mischief: number; speed: "fast" | "normal" | "slow"; until: Goal; season: number; seed: number | null;
}
export type RunStatus = "waiting" | "running" | "done" | "stopped" | "failed" | "lost";
export interface BotRun {
  id: number; created_at: string; status: RunStatus; setup: BotSetup & { seed: number }; until: Goal; note: string | null; stop: boolean; facts: { calls?: number; typical_ms?: number; slowest_ms?: number };
  bugs: number; checks: number; last: string | null; games: { id: number; name: string; done: number; matches: number }[];
}
export interface BotsView { seasons: number[]; runs: BotRun[] }
export interface BotLine { id: number; at: string; game: string | null; level: "info" | "ok" | "bug"; body: string }
export interface BotGame {
  run: number; status: RunStatus; until: Goal; go: boolean; stop: boolean; season: number; person: boolean; bugs: number; matches: number; done: number;
  next: { id: number; stage: string | null; home: string; away: string } | null;
}

export const busy = (s: RunStatus) => s === "waiting" || s === "running";
export function statusText(r: Pick<BotRun, "status" | "stop" | "note">): string {
  if (busy(r.status) && r.stop) return "Stopping after this player";
  return { waiting: "Starting, takes about a minute", running: "Playing", done: "Finished", stopped: "Stopped", failed: r.note ?? "Stopped by an error", lost: "No sign of life for 5 minutes" }[r.status];
}

/** What is wrong with these choices, in words. Null when the bots can start. */
export function problem(s: BotSetup): string | null {
  if (s.teams.length < 2) return "Choose at least two teams.";
  if (s.teams.length - (s.me ? 1 : 0) < 1) return "At least one team needs a bot.";
  return null;
}

const label = (list: readonly (readonly [string, string])[], k: string) => list.find(([x]) => x === k)?.[1] ?? k;
/** Plain text to paste into a chat: the choices, every bug, then the checks and the last lines. */
export function report(r: BotRun, log: BotLine[], version: string): string {
  const line = (l: BotLine) => `${l.at.slice(11, 19)} ${l.game ? `[${l.game}] ` : ""}${l.body}`;
  const of = (level: BotLine["level"]) => log.filter((l) => l.level === level), bugs = of("bug"), s = r.setup;
  return [
    `BOT REPORT, run ${r.id}, ${r.created_at.slice(0, 16).replace("T", " ")} UTC, version ${version}`,
    `Status: ${statusText(r)}. ${bugs.length} bug${bugs.length === 1 ? "" : "s"}, ${of("ok").length} checks passed.`,
    `Setup: ${s.games} game(s), until "${label(GOALS, r.until)}", speed ${s.speed}, season ${s.season}, seed ${s.seed}, spending ${s.spend}, randomness ${s.chance}, mischief ${s.mischief}${s.me ? `, a person plays ${s.me}` : ""}`,
    `Teams: ${s.teams.map((t) => `${t.code} ${t.code === s.me ? "(person)" : label(STYLES, t.style)}`).join(", ")}`,
    r.facts.calls ? `Calls: ${r.facts.calls}, typical ${r.facts.typical_ms} ms, worst ${r.facts.slowest_ms} ms` : null,
    "", `BUGS (${bugs.length})`, ...(bugs.length ? bugs.slice(0, 100).map(line) : ["none"]),
    ...(bugs.length > 100 ? [`and ${bugs.length - 100} more`] : []),
    "", "PASSED", ...of("ok").map(line), "", "LAST LINES", ...log.slice(-60).map(line),
  ].filter((x) => x !== null).join("\n");
}

export const explainBots = (m: string | undefined): string => ({
  already_running: "Bots are already playing. Stop them first, or wait until they finish.", invalid_setup: "Check the teams and the number of games.",
  season_loaded: "This game already has a season.", season_not_started: "The auction isn’t finished yet.", no_such_season: "The match data isn’t there yet. It comes with the first bot run.",
  no_such_run: "This run is gone.", staging_only: "Bots play on staging only.", owner_only: "Only the owner of the app can do this.",
})[m ?? ""] ?? "That didn’t work. Check your connection and try again.";

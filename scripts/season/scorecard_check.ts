// The provisional points of a few IPL 2026 matches against Cricsheet's without dot balls. Never prints the key.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl, type LeaguePlayer, TEAM } from "../../src/lib/scoring/import.ts";
import { linkNames, toProvisional } from "../../src/lib/scoring/scorecard.ts";
const dir = process.argv[2], KEY = process.env.KEY!;
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r.name, r.cricsheet_id]));
const all = csv("data/players_2027.csv").map((r, i) => ({ id: i + 1, name: r.name, role: r.role, ipl_team: r.ipl_team, cricsheet_id: ids.get(r.name) || null })) as LeaguePlayer[];
const ms = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch).filter((m) => isIpl(m, "2026"));
const ask = async (path: string, p: Record<string, string>) => { const j = await (await fetch(`https://api.cricapi.com/v1/${path}?${new URLSearchParams({ apikey: KEY, ...p })}`)).json() as any; console.log("SC", path, "cost", j.info?.hitsUsed, "today", j.info?.hitsToday, j.status, j.reason ?? ""); return j.data; };
// Players who took part and did nothing a card shows.
let quiet = 0, part = 0; for (const m of ms) for (const l of statLines(m)) { part++; if (!l.balls && !l.legal_balls && !l.catches && !l.stumpings && !l.direct_run_outs && !l.shared_run_outs && !l.out) quiet++; }
console.log(`SC took part without batting, bowling or a catch: ${quiet} of ${part} in ${ms.length} matches`);
const next = await ask("series", { search: "Indian Premier League" }); console.log("SC series", (next ?? []).map((s: any) => `${s.name} ${s.startDate} ${s.matches}`).join(" | "));
const S = "87c62aac-bc3c-4738-ab93-19da0690488f", series = await ask("series_info", { id: S }); const list = (series?.matchList ?? []) as any[]; console.log("SC one match in the list", JSON.stringify(list[0]).slice(0, 600));
const squads = await ask("series_squad", { id: S }) as any[] | null;
if (squads) for (const t of squads) { const code = TEAM[t.teamName] ?? t.teamName, names = t.players.map((p: any) => p.name as string), mine = all.map((p) => ({ ...p })); const { ids: link } = linkNames(names, mine); const odd = [...link].filter(([n, p]) => n !== p.name).map(([n, p]) => `${n} = ${p.name}`); if (odd.length) console.log(`SC squad ${code}: ${odd.join("; ")}`); }
const weight = (m: CricsheetMatch) => statLines(m).reduce((n, l) => n + 3 * (l.direct_run_outs + l.shared_run_outs) + 2 * l.stumpings, 0) + m.innings.flatMap((i) => i.overs ?? []).flatMap((o) => o.deliveries).flatMap((d) => d.wickets ?? []).filter((w) => w.kind === "caught and bowled" || w.fielders?.some((f) => f.substitute)).length * 3;
const pick = [...ms].filter((m) => m.info.outcome.result !== "no result").sort((a, b) => weight(b) - weight(a)).slice(0, 3);
for (const m of pick) {
  const x = list.find((y) => Math.abs(Date.parse(y.date) - Date.parse(m.info.dates[0])) < 9e7 && m.info.teams.every((t) => y.name.includes(t))); if (!x) { console.log("SC not listed", m.info.teams.join(" v "), m.info.dates[0]); continue; }
  const card = await ask("match_scorecard", { id: x.id }); if (!card) continue;
  // The league's teams are for 2027; in 2026 some played elsewhere.
  const was = new Map(statLines(m).map((l) => [l.id, TEAM[Object.entries(m.info.players).find(([, n]) => n.includes(l.name))![0]]])), then = all.map((p) => ({ ...p, ipl_team: was.get(p.cricsheet_id ?? "") ?? "-" }));
  const r = toProvisional(card, then); if ("problem" in r) { console.log("SC", x.name, "PROBLEM", r.problem, JSON.stringify(card.score)); continue; }
  const got = new Map(r.match.players.map((p) => [p.player_id, p])); let same = 0; const diff: string[] = [];
  for (const l of statLines(m)) { const p = then.find((y) => y.cricsheet_id === l.id); if (!p) continue; const want = score({ ...l, dots: 0 }, p.role), g = got.get(p.id); if (g?.points === want.points) same++; else diff.push(`${p.name}: ${g ? `${g.points} ${JSON.stringify(g.breakdown)}` : "missing"} / ${want.points} ${JSON.stringify(want.breakdown)}`); got.delete(p.id); }
  console.log(`SC ${x.name}, ${r.match.date} ${r.match.starts_at} ${r.match.stage}: ${same} equal, ${diff.length} differ, extra ${[...got.keys()].map((i) => then.find((p) => p.id === i)!.name).join(", ") || "nobody"}; unknown: ${r.unknown.join(", ")}`); diff.forEach((d) => console.log("SC   ", d));
  console.log("SC    ", card.scorecard.flatMap((i: any) => i.batting.map((b: any) => b["dismissal-text"])).filter((t: string) => /run out|st |c&|c &|c and|sub/i.test(t)).join(" | "));
}

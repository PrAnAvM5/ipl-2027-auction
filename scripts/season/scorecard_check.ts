// CricketData's scorecards against Cricsheet's balls for a few IPL 2026 matches, and what missing dot balls would cost. Never prints the key.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl } from "../../src/lib/scoring/import.ts";
const dir = process.argv[2], KEY = process.env.KEY!;
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const full = new Map(csv("data/cricsheet_ids.csv").filter((r) => r.cricsheet_id).map((r) => [r.cricsheet_id, r.name])), roles = new Map(csv("data/players_2027.csv").map((r) => [r.name, r.role]));
const ms = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch).filter((m) => isIpl(m, "2026"));
// 1. Dots: how big, and how well overs, runs and wickets guess them.
const rows: { n: number; r: number; w: number; d: number }[] = [];
for (const m of ms) for (const l of statLines(m)) if (l.legal_balls) rows.push({ n: l.legal_balls, r: l.conceded, w: l.wickets, d: l.dots });
let best = { a: 0, b: 0, e: 1e9 };
for (let a = 0.3; a < 0.9; a += 0.005) for (let b = 0; b < 0.4; b += 0.005) { const e = rows.reduce((s, x) => s + (Math.max(0, a * x.n - b * x.r) - x.d) ** 2, 0); if (e < best.e) best = { a, b, e }; }
const guess = (n: number, r: number) => Math.round(Math.max(0, best.a * n - best.b * r));
const off = rows.map((x) => Math.abs(guess(x.n, x.r) - x.d)).sort((a, b) => a - b), avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
console.log(`SC dots per bowler per match: average ${avg(rows.map((x) => x.d)).toFixed(1)}, most ${Math.max(...rows.map((x) => x.d))}. Guess ${best.a.toFixed(3)}*balls-${best.b.toFixed(3)}*runs is off by ${avg(off).toFixed(2)} on average, 90% within ${off[Math.floor(off.length * 0.9)]}, worst ${off.at(-1)}; sum over all ${rows.reduce((s, x) => s + guess(x.n, x.r) - x.d, 0)} of ${rows.reduce((s, x) => s + x.d, 0)}`);
// 2. The scorecards.
let used = "";
const ask = async (path: string, p: Record<string, string>) => { const r = await fetch(`https://api.cricapi.com/v1/${path}?${new URLSearchParams({ apikey: KEY, ...p })}`); const j = await r.json() as any; used = `${path} cost ${j.info?.hitsUsed}, today ${j.info?.hitsToday}`; console.log("SC", used, j.status, j.reason ?? ""); return j.data; };
const series = await ask("series_info", { id: "87c62aac-bc3c-4738-ab93-19da0690488f" });
const list = (series?.matchList ?? []) as any[]; console.log("SC matches listed", list.length, "with ball by ball", list.filter((x) => x.bbbEnabled).length);
const final = list.find((x) => /Final,/.test(x.name) && x.date === "2026-05-31");
const pick = [final, list.find((x) => x.date === "2026-05-24"), list.find((x) => x.date === "2026-04-25")].filter(Boolean);
const norm = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
for (const x of pick) {
  const d = await ask("match_scorecard", { id: x.id }); if (!d) continue;
  const m = ms.find((y) => y.info.dates[0] === x.date.slice(0, 10) && y.info.teams.every((t) => d.teams.includes(t))); if (!m) { console.log("SC no match for", d.name); continue; }
  const lines = statLines(m), diffs: string[] = []; let same = 0, unnamed = 0;
  const cat: Record<string, any> = {}, bat: Record<string, any> = {}, bow: Record<string, any> = {}, texts: string[] = [];
  for (const i of d.scorecard) { for (const b of i.batting) { bat[norm(b.batsman.name)] = b; texts.push(b["dismissal-text"]); } for (const b of i.bowling) bow[norm(b.bowler.name)] = b; for (const c of i.catching) if (c.catcher) cat[norm(c.catcher.name)] = c; }
  for (const l of lines) { const n = full.get(l.id); if (!n) { unnamed++; continue; } const k = norm(n), a = bat[k], b = bow[k], c = cat[k], t: string[] = [];
    if ((a?.r ?? 0) !== l.runs || (a?.b ?? 0) !== l.balls || (a?.["4s"] ?? 0) !== l.fours || (a?.["6s"] ?? 0) !== l.sixes) t.push(`bat ${a ? `${a.r}(${a.b}) ${a["4s"]}x4 ${a["6s"]}x6` : "-"} / ${l.runs}(${l.balls}) ${l.fours}x4 ${l.sixes}x6`);
    const balls = b ? Math.floor(b.o) * 6 + Math.round((b.o % 1) * 10) : 0; if (balls !== l.legal_balls || (b?.r ?? 0) !== l.conceded || (b?.w ?? 0) !== l.wickets || (b?.m ?? 0) !== l.maidens) t.push(`bowl ${b ? `${b.o}-${b.m}-${b.r}-${b.w}` : "-"} / ${l.legal_balls}b ${l.maidens} ${l.conceded} ${l.wickets}`);
    if ((c?.catch ?? 0) + (c?.cb ?? 0) !== l.catches || (c?.stumped ?? 0) !== l.stumpings || (c?.runout ?? 0) !== l.direct_run_outs + l.shared_run_outs) t.push(`field ${c ? `c${c.catch} cb${c.cb} st${c.stumped} ro${c.runout}` : "-"} / c${l.catches} st${l.stumpings} ro${l.direct_run_outs}+${l.shared_run_outs}`);
    if (t.length) diffs.push(`${n}: ${t.join("; ")}`); else same++; }
  const silent = lines.filter((l) => { const n = full.get(l.id); return n && !bat[norm(n)] && !bow[norm(n)] && !cat[norm(n)]; }).map((l) => full.get(l.id));
  console.log(`SC ${d.name}: ${same} of our players equal, ${diffs.length} differ, ${unnamed} not in our list; took part but not on the card: ${silent.join(", ") || "nobody"}`); diffs.forEach((s) => console.log("SC   ", s)); console.log("SC    dismissals:", texts.filter((t) => /run out|st |&|sub/.test(t)).join(" | "));
}

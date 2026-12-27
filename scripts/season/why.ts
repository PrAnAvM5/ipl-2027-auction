// What could explain each difference with Dream11's own totals: counts per player, to line up with the gap.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CricsheetMatch, score, statLines } from "../../src/lib/scoring/dream11.ts";
import { isIpl } from "../../src/lib/scoring/import.ts";
const dir = process.argv[2];
const csv = (f: string) => { const [head, ...rows] = readFileSync(f, "utf8").trim().split(/\r?\n/).map((l) => l.split(",")); return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]]))); };
const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r.name, r.cricsheet_id])), roles = new Map(csv("data/players_2027.csv").map((r) => [r.name, r.role]));
const theirs = JSON.parse(readFileSync("tests/fixtures/dream11_ipl_2026.json", "utf8")).season as [string, number, number, number, number, number][];
const BAT = ["runs", "boundaries", "milestone", "duck", "strike_rate"] as const, BOWL = ["wickets", "bowled_lbw", "wicket_bonus", "dots", "maidens", "economy"] as const, F = ["catches", "stumpings", "run_outs"] as const;
const ms = readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => [f, JSON.parse(readFileSync(join(dir, f), "utf8")) as CricsheetMatch] as const).filter(([, m]) => isIpl(m, "2026")).sort((a, b) => a[1].info.dates[0].localeCompare(b[1].info.dates[0]));
for (const [name, n, total, ...parts] of theirs) {
  const id = ids.get(name); if (!id) { console.log("WHY no id", name); continue; }
  const role = roles.get(name)!, sum = [0, 0, 0]; let games = 0; const c: Record<string, number> = {}; const add = (k: string, v = 1) => (c[k] = (c[k] ?? 0) + v); const bat: string[] = [], bowl: string[] = [], field: string[] = []; const subs: string[] = [];
  for (const [, m] of ms) {
    const l = statLines(m).find((x) => x.id === id); if (!l) continue; games++;
    const d = m.info.dates[0].slice(5), off = m.info.outcome.result === "no result" ? "*" : "", b = score(l, role).breakdown;
    BAT.forEach((k) => (sum[0] += b[k] ?? 0)); BOWL.forEach((k) => (sum[1] += b[k] ?? 0)); F.forEach((k) => (sum[2] += b[k] ?? 0));
    if (l.balls) bat.push(`${d}${off} ${l.runs}(${l.balls})${l.out ? "" : "no"} sr${b.strike_rate ?? 0}${b.duck ? " duck" : ""}`);
    if (l.catches + l.stumpings + l.direct_run_outs + l.shared_run_outs) field.push(`${d} c${l.catches} st${l.stumpings} d${l.direct_run_outs} s${l.shared_run_outs}`);
    let faced = 0;
    for (const inn of m.innings) { if (inn.super_over) { add("superover"); continue; } for (const o of inn.overs ?? []) { let mb = 0; let allzero = true; let balls = 0; let mine = 0;
      for (const x of o.deliveries) { const e = x.extras ?? {};
        if (x.batter === l.name) { faced++; if (e.noballs) add("faced_nb"); }
        for (const w of x.wickets ?? []) if (w.player_out === l.name && l.runs === 0) add(`duck_${w.kind}`);
        if (x.bowler !== l.name) continue; mine++; if (x.runs.total) allzero = false; if (!e.wides && !e.noballs) balls++;
        if (!e.wides && !e.noballs && x.runs.batter === 0) { if (e.legbyes) add("dot_legbye"); if (e.byes) add("dot_bye"); if (e.penalty) add("dot_pen"); if (x.wickets?.some((w) => w.kind === "run out")) add("dot_runout"); if (x.wickets?.some((w) => w.kind !== "run out")) add("dot_wicket"); if (!e.legbyes && !e.byes && x.runs.total === 0) add("dot_plain"); }
        if (e.noballs && x.runs.batter === 0) add("nb_nobat"); mb++; } 
      if (l.maidens && balls === 6 && !allzero && mine === o.deliveries.length) { const con = o.deliveries.reduce((s, x) => s + x.runs.batter + (x.extras?.wides ?? 0) + (x.extras?.noballs ?? 0), 0); if (!con) add("maiden_with_byes"); } } }
    if (l.legal_balls) { const e = (l.conceded / l.legal_balls) * 6; bowl.push(`${d}${off} ${l.legal_balls}b ${l.conceded}r ${l.wickets}w ${l.dots}. m${l.maidens} e${e.toFixed(2)}=${b.economy ?? 0}`); }
  }
  const gap = parts.map((p, i) => p - sum[i]), rest = total - parts[0] - parts[1] - parts[2];
  console.log(`WHY ${name} (${role}) n ${n}/${games} gap ${gap.join("/")} rest ${rest}=4x${rest / 4} ${JSON.stringify(c)}`);
  if (gap[0]) console.log(`WHY    bat: ${bat.join("; ")}`);
  if (gap[1]) console.log(`WHY    bowl: ${bowl.join("; ")}`);
  if (gap[2]) console.log(`WHY    field: ${field.join("; ")}`);
}

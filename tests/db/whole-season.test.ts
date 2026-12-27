import { existsSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import type { ImportMatch } from "../../src/lib/scoring/import";
import { Game, TEAMS, type Team } from "./harness";

// A real season with real scores, moved so that its middle is today. Made by scripts/season/prepare.ts; see the workflow
// "Stress test", season. Everywhere else a made-up season is played, because Cricsheet's files aren't in this repository.
const FILE = process.env.SEASON_FILE ?? "";
const DAY = 864e5;
type Source = { league: [number, string, string | null][]; matches: ImportMatch[]; second: Record<string, Record<string, number>> };

/** Without that file: a made-up season of the same shape, 70 league matches and 4 playoffs, always the same one. */
function madeUp(): Source {
  const csv = (f: string) => readFileSync(f, "utf8").trim().split(/\r?\n/).slice(1).map((l) => l.split(","));
  const ids = new Map(csv("data/cricsheet_ids.csv").map((r) => [r[0], r[1]]));
  const players = csv("data/players_2027.csv").map((r, i) => ({ id: i + 1, name: r[0], team: r[1], c: ids.get(r[0]) || null }));
  let seed = 2027; const rand = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const src: Source = { league: players.map((p) => [p.id, p.name, p.c]), matches: [], second: {} };
  for (let i = 0; i < 74; i++) {
    const a = i % 10, b = (a + 1 + (Math.floor(i / 10) % 9)) % 10, teams: [string, string] = [TEAMS[a], TEAMS[b]];
    const id = String(9000000 + i), date = new Date(Date.UTC(2026, 2, 28) + Math.floor(i * 0.86) * DAY).toISOString().slice(0, 10), abandoned = i === 20;
    const on = teams.flatMap((t) => players.filter((p) => p.team === t && p.c).map((p) => ({ p, r: rand(1000) })).sort((x, y) => x.r - y.r).slice(0, 12));
    const scored = abandoned ? [] : on.map(({ p }) => ({ player_id: p.id, points: rand(150) - 6, breakdown: {} }));
    src.matches.push({ cricsheet_id: id, date, teams, abandoned, players: scored, unlinked: [], match_no: i < 70 ? i + 1 : null, stage: i < 70 ? null : ["Qualifier 1", "Eliminator", "Qualifier 2", "Final"][i - 70] } as unknown as ImportMatch);
    src.second[id] = Object.fromEntries(scored.map((s) => [players[s.player_id - 1].c!, s.points]));
  }
  return src;
}

it("a whole IPL season, day by day, gives every team exactly the points it should have", async () => {
  if (FILE && !existsSync(FILE)) throw new Error("The season file is missing.");
  const src = FILE ? (JSON.parse(readFileSync(FILE, "utf8")) as Source) : madeUp();
  const g = await Game.create();
  try {
    const names = new Map((await g.q(`select id, name from players`)).map((p) => [p.name as string, p.id as number]));
    const mine = new Map(src.league.map(([id, name]) => [id, names.get(name)!])); // file order to database number
    const byCricsheet = new Map(src.league.filter((p) => p[2]).map(([, name, c]) => [c!, names.get(name)!]));
    expect([...mine.values()].every(Boolean)).toBe(true);

    const [{ today }] = await g.q(`select ((now() at time zone 'Asia/Kolkata')::date)::text today`);
    const first = Date.parse(src.matches[0].date), shift = Date.parse(today) - 24 * DAY - first; // the season is 24 days old
    const move = (d: string) => new Date(Date.parse(d) + shift).toISOString().slice(0, 10);
    const season = src.matches.map((m) => ({ ...m, date: move(m.date), players: m.players.map((p) => ({ ...p, player_id: mine.get(p.player_id)! })) }));
    const real = (m: ImportMatch) => new Map(Object.entries(src.second[m.cricsheet_id]).flatMap(([c, pts]) => (byCricsheet.has(c) ? [[byCricsheet.get(c)!, pts] as const] : [])));

    // Fixtures first, like the owner loads them. Two games on one day: the first starts in the afternoon.
    const perDay = new Map<string, number>();
    const start = new Map<string, number>();
    const fixtures = season.map((m, i) => {
      const n = (perDay.get(m.date) ?? 0) + 1; perDay.set(m.date, n);
      const two = season.filter((x) => x.date === m.date).length > 1;
      const at = `${m.date}T${two && n === 1 ? "15:30" : "19:30"}:00+05:30`;
      start.set(m.cricsheet_id, Date.parse(at));
      return { match_no: i + 1, home: m.teams[0], away: m.teams[1], starts_at: at, stage: m.stage ?? "" };
    });
    await g.q(`update auction_state set open_room = null where game_id = 1`);
    expect(await g.as("CSK", `select admin_load_fixtures($1)`, [JSON.stringify(fixtures)])).toBe(season.length);

    // Eight squads of 18, of players who really played that season.
    const teams = TEAMS.filter((t) => t !== "DC" && t !== "MI");
    const games = new Map<number, number>();
    season.forEach((m) => m.players.forEach((p) => games.set(p.player_id, (games.get(p.player_id) ?? 0) + 1)));
    const abroad = new Set((await g.q(`select id from players where is_overseas`)).map((r) => r.id));
    const regulars = [...games].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([id]) => id);
    const squads = new Map<Team, number[]>(teams.map((t) => [t, []]));
    for (const id of regulars) {
      const t = teams.filter((x) => { const s = squads.get(x)!; return s.length < 18 && (!abroad.has(id) || s.filter((p) => abroad.has(p)).length < 7); }).sort((a, b) => squads.get(a)!.length - squads.get(b)!.length)[0];
      if (t) squads.get(t)!.push(id);
    }
    await g.as("CSK", `select admin_load_squads($1)`, [JSON.stringify({ teams: Object.fromEntries([...squads].map(([t, ids]) => [t, { players: ids.map((player_id) => ({ player_id, price_lakh: 100 })) }])) })]);
    const free = regulars.filter((id) => ![...squads.values()].flat().includes(id));

    // Our own books, kept apart from the database: who has a player from when, and which cards were played.
    const owned: { id: number; t: Team; from: number; to: number }[] = [...squads].flatMap(([t, ids]) => ids.map((id) => ({ id, t, from: 0, to: Infinity })));
    const cards: { m: string; t: Team; kind: "surge" | "kill"; target?: number }[] = [];
    const ownerAt = (id: number, at: number) => owned.find((o) => o.id === id && o.from <= at && at < o.to)?.t;
    const book = (upTo: string) => {
      const sum = new Map<Team, number>(teams.map((t) => [t, 0]));
      for (const m of season.filter((x) => x.date <= upTo && !x.abandoned)) for (const [id, pts] of real(m)) {
        const t = ownerAt(id, start.get(m.cricsheet_id)!);
        if (!t || cards.some((c) => c.m === m.cricsheet_id && c.kind === "kill" && c.target === id)) continue;
        sum.set(t, sum.get(t)! + pts * (cards.some((c) => c.m === m.cricsheet_id && c.kind === "surge" && c.t === t) ? 2 : 1));
      }
      return Object.fromEntries(sum);
    };
    const table = async () => Object.fromEntries(((await g.as<any>("RR", `select leaderboard()`)).rows as any[]).filter((r) => teams.some((t) => g.pid(t) === r.participant_id)).map((r) => [teams.find((t) => g.pid(t) === r.participant_id)!, r.points]));
    let slowest = 0, checked = 0;
    /** What the job does: every run sends all matches so far again. */
    const run = async (upTo: string) => {
      const t = performance.now();
      await g.q(`select _import_matches($1)`, [JSON.stringify(season.filter((m) => m.date <= upTo))]);
      slowest = Math.max(slowest, performance.now() - t);
      expect(await table(), `after ${upTo}`).toEqual(book(upTo));
      checked++;
    };
    const dates = [...new Set(season.map((m) => m.date))];
    for (const d of dates.filter((x) => x < today)) await run(d);
    const beforeToday = await table();

    // Today: trades (they count from Monday), an injury (counts at once), and cards for coming matches.
    const [{ monday }] = await g.q(`select extract(epoch from _next_monday()) * 1000 as monday`);
    const swap = (a: Team, b: Team, x: number, y: number) => { for (const [id, to] of [[x, b], [y, a]] as const) { const o = owned.find((w) => w.id === id && w.to === Infinity)!; o.to = Number(monday); owned.push({ id, t: to, from: Number(monday), to: Infinity }); } };
    for (const [a, b] of [["RR", "GT"], ["KKR", "SRH"], ["RCB", "PBKS"]] as [Team, Team][]) {
      const kind = (id: number) => abroad.has(id);
      const x = squads.get(a)!.find((p) => !kind(p))!, y = squads.get(b)!.find((p) => !kind(p))!;
      await g.as(a, `select team_send($1, 'Swap?')`, [g.pid(b)]);
      expect((await g.as<any[]>(b, `select team_chat($1)`, [g.pid(a)])).at(-1).body).toBe("Swap?");
      await g.as(b, `select trade_answer($1, true)`, [await g.as(a, `select trade_offer($1, $2, $3, 50)`, [g.pid(b), [x], [y]])]);
      swap(a, b, x, y);
    }
    const hurt = squads.get("LSG")!.find((p) => !abroad.has(p))!, sub = free.find((p) => !abroad.has(p))!;
    await g.as("CSK", `select admin_decide_replacement($1, true)`, [await g.as("LSG", `select replacement_ask($1, $2)`, [hurt, sub])]);
    const [{ at }] = await g.q(`select extract(epoch from valid_from) * 1000 as at from ownerships where player_id = $1 and valid_to is null`, [sub]);
    owned.find((o) => o.id === hurt)!.to = Number(at); owned.push({ id: sub, t: "LSG", from: Number(at), to: Infinity });
    expect(await table(), "nothing already earned moves").toEqual(beforeToday);

    const ids = new Map((await g.q(`select id, match_no from matches`)).map((m) => [m.match_no as number, m.id as number]));
    const coming = season.map((m, i) => ({ m, id: ids.get(i + 1)! })).filter(({ m }) => start.get(m.cricsheet_id)! > Date.now() + 2 * 36e5);
    for (const [i, t] of teams.entries()) for (let k = 0; k < 5; k++) {
      const { m, id } = coming[(i * 3 + k * 5) % coming.length];
      if (cards.some((c) => c.m === m.cricsheet_id && c.t === t && c.kind === "surge")) continue;
      await g.as(t, `select declare_power($1, 'surge')`, [id]); cards.push({ m: m.cricsheet_id, t, kind: "surge" });
    }
    let kills = 0;
    for (const [i, t] of teams.entries()) {
      const { m, id } = coming[(i * 4 + 2) % coming.length];
      const target = m.players.map((p) => p.player_id).find((p) => { const o = ownerAt(p, start.get(m.cricsheet_id)!); return o && o !== t && !cards.some((c) => c.m === m.cricsheet_id && c.target === p); });
      if (!target) continue;
      const e = await g.err(t, `select declare_power($1, 'kill', $2)`, [id, target]);
      if (e === "not_in_this_match") continue; // he has another IPL team in 2027 than he had that season
      expect(e).toBeNull(); cards.push({ m: m.cricsheet_id, t, kind: "kill", target }); kills++;
    }
    for (const d of dates.filter((x) => x >= today)) await run(d);

    // The end: every fixture found its match, once; repeating everything changes nothing; a late correction comes through.
    const rows = await g.q(`select match_no, cricsheet_id, status from matches order by match_no`);
    expect(rows.map((r) => r.cricsheet_id)).toEqual(season.map((m) => m.cricsheet_id));
    const end = await table();
    await run(dates.at(-1)!);
    expect(await table()).toEqual(end);
    const last = season.filter((m) => !m.abandoned).at(-1)!, star = last.players.find((p) => ownerAt(p.player_id, start.get(last.cricsheet_id)!) && !cards.some((c) => c.m === last.cricsheet_id))!;
    await g.q(`select _import_matches($1)`, [JSON.stringify([{ ...last, players: last.players.map((p) => (p === star ? { ...p, points: p.points + 7 } : p)) }])]);
    const t = ownerAt(star.player_id, start.get(last.cricsheet_id)!)!;
    expect((await table())[t]).toBe(end[t] + 7);
    expect((await g.q(`select health_check() h`))[0].h).toMatchObject({ purse_mismatches: 0, owned_in_sets: 0 });
    console.log(`REHEARSAL ${season.length} matches on ${dates.length} days, table checked ${checked} times, 3 trades, 1 injury, ${cards.length - kills} surges, ${kills} kill switches; slowest import ${Math.round(slowest)} ms`);
    console.log("REHEARSAL final table " + Object.entries(end).sort((a, b) => Number(b[1]) - Number(a[1])).map(([c, p]) => `${c} ${p}`).join(", "));
  } finally { await g.close(); }
}, 600_000);

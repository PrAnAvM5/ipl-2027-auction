// Gives "Game by bots" on staging a season to look at: real IPL results on other dates, the last matches still to come.
// Usage: DB_URL=... node --experimental-strip-types scripts/season/practice.ts <season.json from prepare.ts>
import { readFileSync } from "node:fs";
import pg from "pg";

const db = process.env.DB_URL!;
if (!db || db.includes("wixkzukpcdazuaocyfyn")) throw new Error("Staging only.");
interface M { cricsheet_id: string; date: string; teams: [string, string]; abandoned: boolean; stage: string | null; match_no: number | null; unlinked: unknown; players: { player_id: number; points: number; breakdown: object }[] }
const { matches, league } = JSON.parse(readFileSync(process.argv[2], "utf8")) as { matches: M[]; league: [number, string][] };
const DAY = 864e5, day = (d: string) => Date.parse(d) / DAY;
const c = new pg.Client({ connectionString: db, ssl: { rejectUnauthorized: false } });
await c.connect();
const all = async (q: string, p: unknown[] = []) => (await c.query(q, p)).rows;
try {
  await c.query("begin");
  if (!(await all("select 1 from auth.users where email = 'csk@ipl2027.test'")).length) throw new Error("This is not staging.");
  const [game] = await all("select id, own_matches from games where name = 'Game by bots'");
  if (!game) throw new Error("There is no Game by bots.");
  const G = game.id as number;
  const here = new Map((await all("select id, name from players")).map((p) => [p.name, p.id])), ids = new Map(league.map(([i, n]) => [i, here.get(n)!]));

  // The auction was ten weeks earlier, so the season fits between then and now. Whole weeks keep trades counting from a Monday.
  if (!game.own_matches)
    for (const t of ["ownerships valid_from valid_to", "trades created_at ends_at answered_at counts_from", "replacements created_at decided_at"]) {
      const [table, ...cols] = t.split(" ");
      await c.query(`update ${table} set ${cols.map((x) => `${x} = ${x} - interval '70 days'`).join(", ")} where game_id = $1`, [G]);
    }
  await c.query("update games set own_matches = true where id = $1", [G]);
  await c.query("delete from power_cards where game_id = $1", [G]);
  await c.query("delete from matches where game_id = $1", [G]);

  let split = 60;
  while (matches[split].date === matches[split - 1].date) split--;
  const [{ today }] = await all("select (now() at time zone 'Asia/Kolkata')::date::text as today");
  const move = day(today) - 1 - day(matches[split - 1].date);
  const done: { id: number; at: string; teams: string[] }[] = [], seen = new Map<string, number>();
  for (const [i, m] of matches.entries()) {
    // The ones to come start in two days at the earliest, so there is time to play a card.
    const d = new Date((day(m.date) + move + (i >= split ? Math.max(0, 3 - (day(matches[split].date) - day(matches[split - 1].date))) : 0)) * DAY).toISOString().slice(0, 10);
    const n = (seen.get(m.date) ?? 0) + 1; seen.set(m.date, n);
    const two = matches.filter((x) => x.date === m.date).length > 1, at = `${d}T${two && n === 1 ? "15:30" : "19:30"}:00+05:30`, over = i < split;
    const [{ id }] = await all(`insert into matches (game_id, cricsheet_id, stage, home, away, starts_at, status, status_fixed, imported_at) values ($1, $2, $3, $4, $5, $6, $7, true, now()) returning id`,
      [G, `practice-${G}-${i + 1}`, m.stage ?? `Match ${m.match_no ?? i + 1}`, m.teams[0], m.teams[1], at, !over ? "scheduled" : m.abandoned ? "abandoned" : "done"]);
    if (!over || m.abandoned) continue;
    done.push({ id, at, teams: m.teams });
    await c.query("insert into match_points (match_id, player_id, points, breakdown) select $1, (x ->> 'id')::int, (x ->> 'points')::int, x -> 'breakdown' from jsonb_array_elements($2::jsonb) x",
      [id, JSON.stringify(m.players.map((p) => ({ id: ids.get(p.player_id), points: p.points, breakdown: p.breakdown ?? {} })))]);
  }
  // Cards the bots could have played: a surge where they had many players, one Kill Switch on a rival's star.
  const teams = await all("select id, franchise_code as code from participants where game_id = $1 and out_at is null and exists (select 1 from ownerships o where o.participant_id = participants.id and o.valid_to is null)", [G]);
  for (const [k, t] of teams.entries()) {
    const best = await all(`select m.id, count(*) n from matches m join match_points mp on mp.match_id = m.id join ownerships o on o.game_id = $1 and o.player_id = mp.player_id and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at)
      where m.game_id = $1 and o.participant_id = $2 group by m.id order by n desc, md5(m.id::text || $2::text) limit $3`, [G, t.id, 2 + (k % 3)]);
    for (const b of best) await c.query("insert into power_cards (game_id, participant_id, match_id, kind, declared_at) select $1, $2, id, 'surge', starts_at - interval '5 hours' from matches where id = $3", [G, t.id, b.id]);
    if (k % 2) continue;
    const [rival] = await all(`select m.id, mp.player_id from matches m join match_points mp on mp.match_id = m.id join ownerships o on o.game_id = $1 and o.player_id = mp.player_id and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at)
      where m.game_id = $1 and o.participant_id <> $2 and mp.points between 60 and 120 and not exists (select 1 from power_cards x where x.match_id = m.id) order by md5(m.id::text || $2::text) limit 1`, [G, t.id]);
    if (rival) await c.query("insert into power_cards (game_id, participant_id, match_id, kind, target_player_id, declared_at) select $1, $2, id, 'kill', $4, starts_at - interval '5 hours' from matches where id = $3", [G, t.id, rival.id, rival.player_id]);
  }
  // The test teams can sign in to it.
  const linked = await c.query(`update participants p set user_id = u.id from auth.users u where p.game_id = $1 and p.user_id is null and u.email = lower(p.franchise_code) || '@ipl2027.test'
    and not exists (select 1 from participants x where x.game_id = $1 and x.user_id = u.id)`, [G]);
  await c.query("commit");

  await c.query("begin");
  const [csk] = await all("select id from auth.users where email = 'csk@ipl2027.test'");
  await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [csk.id, JSON.stringify({ "x-game": String(G) })]);
  await c.query("set local role authenticated");
  const [{ b }] = await all("select leaderboard() b");
  const code = new Map((await all("select id, franchise_code from participants")).map((p) => [p.id, p.franchise_code]));
  console.log(`PRACTICE game ${G}: ${b.matches_done} matches scored, ${matches.length - split} to come, first ${done[0].at}, last scored ${done.at(-1)!.at}; ${linked.rowCount} test teams can sign in`);
  for (const r of b.rows) console.log(`PRACTICE ${code.get(r.participant_id)} ${r.points} points, last day ${r.last_day_points}${r.out ? ", out" : ""}, ${r.surges_left} surges left, ${r.kills_left} kills left`);
  const [{ l }] = await all("select match_list() l"); console.log(`PRACTICE matches listed: ${l.length}, locked and still scheduled: ${l.filter((m: { status: string; locked: boolean }) => m.status === "scheduled" && m.locked).length}`);
  await c.query("rollback");
  for (const o of [1, 2]) { await c.query("begin"); await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [csk.id, JSON.stringify({ "x-game": String(o) })]); await c.query("set local role authenticated"); const [{ n }] = await all("select jsonb_array_length(match_list()) n"); console.log(`PRACTICE Game ${o} sees ${n} matches`); await c.query("rollback"); }
} catch (e) { await c.query("rollback"); throw e; } finally { await c.end(); }

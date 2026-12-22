import { randomUUID } from "node:crypto";
import pg from "pg";
import { ADMIN_URL, TEMPLATE_DB, dbUrl } from "./config";

export const TEAMS = ["CSK", "DC", "GT", "KKR", "LSG", "MI", "PBKS", "RR", "RCB", "SRH"] as const;
export type Team = (typeof TEAMS)[number];

export class Game {
  readonly users = new Map<Team, string>(); // team -> auth user id
  readonly participants = new Map<Team, string>(); // team -> participant id

  private constructor(readonly name: string, readonly su: pg.Pool) {
    // Dropping the test database can cut an idle connection just as the pool closes it (57P01).
    su.on("error", (e: Error & { code?: string }) => {
      if (e.code !== "57P01") throw e;
    });
  }

  /** Fresh copy of the template database with 10 participants; CSK is the admin/host. */
  static async create(): Promise<Game> {
    const name = `ipl_t_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`create database ${name} template ${TEMPLATE_DB}`);
    await admin.end();
    const game = new Game(name, new pg.Pool({ connectionString: dbUrl(name), max: 6 }));
    for (const team of TEAMS) {
      const uid = randomUUID();
      await game.su.query(`insert into auth.users (id, email) values ($1, $2)`, [uid, `${team.toLowerCase()}@test`]);
      const { rows } = await game.su.query(
        `insert into participants (franchise_code, display_name, email, is_admin, user_id)
         values ($1, $2, $3, $4, $5) returning id`,
        [team, `${team} owner`, `${team.toLowerCase()}@test`, team === "CSK", uid],
      );
      game.users.set(team, uid);
      game.participants.set(team, rows[0].id);
    }
    return game;
  }

  /** Runs a query as a logged-in participant, through the same grants and RLS as the real app. */
  async as<T = any>(team: Team, sql: string, params: unknown[] = []): Promise<T> {
    const c = await this.su.connect();
    try {
      await c.query("begin");
      await c.query("set local role authenticated");
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [this.users.get(team)]);
      const { rows } = await c.query(sql, params);
      await c.query("commit");
      const first = rows[0];
      return (first && Object.keys(first).length === 1 ? Object.values(first)[0] : rows) as T;
    } catch (e) {
      await c.query("rollback");
      throw e;
    } finally {
      c.release();
    }
  }

  /** Calls a function as a participant and returns its error message, or null on success. */
  async err(team: Team, sql: string, params: unknown[] = []): Promise<string | null> {
    try {
      await this.as(team, sql, params);
      return null;
    } catch (e) {
      return (e as Error).message;
    }
  }

  async q<T = any>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (await this.su.query(sql, params)).rows as T[];
  }

  async playerId(name: string): Promise<number> {
    const [r] = await this.q(`select id from players where name = $1`, [name]);
    if (!r) throw new Error(`no player ${name}`);
    return r.id;
  }

  pid(team: Team): string {
    return this.participants.get(team)!;
  }

  async purse(team: Team): Promise<number> {
    const [r] = await this.q(`select purse_lakh from participants where id = $1`, [this.pid(team)]);
    return r.purse_lakh;
  }

  async lot(id: number) {
    const [r] = await this.q(`select * from lots where id = $1`, [id]);
    return r;
  }

  /** Makes the running timer expire now, instead of waiting in real time. */
  async expire(lotId: number) {
    await this.q(`update lots set deadline = clock_timestamp() - interval '1 ms' where id = $1`, [lotId]);
  }

  /** Puts a single player on the block as a one-lot set and starts it. */
  async startLotFor(playerName: string): Promise<number> {
    const pid = await this.playerId(playerName);
    const [s] = await this.q(
      `insert into auction_sets (ordinal, name) values ((select coalesce(max(ordinal),0)+1 from auction_sets), 'test') returning id`,
    );
    const [p] = await this.q(`select is_capped from players where id = $1`, [pid]);
    const [l] = await this.q(
      `insert into lots (set_id, ordinal, player_id, base_lakh) values ($1, 1, $2, $3) returning id`,
      [s.id, pid, p.is_capped ? 200 : 30],
    );
    await this.as("CSK", `select host_start_lot($1)`, [l.id]);
    return l.id;
  }

  async close() {
    await this.su.end();
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${this.name} with (force)`);
    await admin.end();
  }
}

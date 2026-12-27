import { serviceRest } from "./accounts";

const URL = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

/** A team acting through the same public API as the app, without a browser. */
export class ApiTeam {
  private constructor(readonly code: string, private readonly token: string) {}

  static async signIn(code: string) {
    const res = await fetch(`${URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email: `${code.toLowerCase()}@ipl2027.test`, password: process.env.STAGING_TEST_PASSWORD }),
    });
    if (!res.ok) throw new Error(`sign in ${code}: ${res.status} ${await res.text()}`);
    return new ApiTeam(code, (await res.json()).access_token);
  }

  async rpc(fn: string, args: object = {}, game = 1) {
    const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: `Bearer ${this.token}`, "Content-Type": "application/json", "x-game": String(game) },
      body: JSON.stringify(args),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${this.code} ${fn}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  bid(lotId: number, lakh: number) {
    return this.rpc("place_bid", { p_lot_id: lotId, p_amount_lakh: lakh });
  }
}

/** Empties every game, opens Game 1's main room and gives every team a full purse, so each test starts the same way. */
export async function resetLeague() {
  const db = serviceRest()!;
  await db.remove("replacements", "id=gt.0");
  await db.remove("team_messages", "id=gt.0");
  await db.remove("team_reads", "read_to=gte.0");
  await db.remove("trades", "id=gt.0"); // their players and log go with them
  await db.remove("fixture_backups", "id=gt.0");
  await db.remove("power_cards", "id=gt.0");
  await db.remove("matches", "id=gt.0"); // points and corrections go with it
  await db.remove("forecast", "game_id=gt.0");
  await db.remove("auction_sets", "id=gt.0"); // lots, bids and events go with it
  await db.remove("chat_messages", "id=gt.0");
  await db.remove("ownerships", "id=gt.0");
  await db.remove("purse_ledger", "id=gt.0");
  await db.remove("join_requests", "id=gt.0");
  await db.remove("marquee_players", "game_id=neq.1");
  await db.remove("participants", "game_id=neq.1");
  await db.remove("squad_backups", "id=gt.0");
  await db.remove("games", "id=gt.2");
  await db.patch("games", "id=gt.0", { invite_code: null });
  await db.rpc("_default_teams", { p_game: 2 });
  await db.patch("participants", "game_id=eq.1", { purse_lakh: 12000, rtm_cards: 0, out_at: null, out_squad: null });
  await db.patch("game_settings", "game_id=eq.1", { phase: "auction", min_squad: 18, short_checked_at: null });
  await db.patch("game_settings", "game_id=eq.2", { phase: "setup" });
  await db.patch("auction_state", "game_id=gt.0", { default_timer_seconds: 30, current_lot_id: null, open_room: null });
  await db.patch("auction_state", "game_id=eq.1", { open_room: "main" });
}

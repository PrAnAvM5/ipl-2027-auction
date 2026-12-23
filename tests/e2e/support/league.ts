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

  async rpc(fn: string, args: object = {}) {
    const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: `Bearer ${this.token}`, "Content-Type": "application/json" },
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

/** Empties the auction and gives every team a full purse, so each test starts the same way. */
export async function resetLeague() {
  const db = serviceRest()!;
  await db.remove("power_cards", "id=gt.0");
  await db.remove("matches", "id=gt.0"); // points and corrections go with it
  await db.remove("forecast", "id=eq.true");
  await db.remove("auction_sets", "id=gt.0"); // lots, bids and events go with it
  await db.remove("chat_messages", "id=gt.0");
  await db.remove("ownerships", "id=gt.0");
  await db.remove("purse_ledger", "id=gt.0");
  await db.patch("participants", "purse_lakh=gte.0", { purse_lakh: 12000, rtm_cards: 0 });
  await db.patch("game_settings", "id=eq.true", { phase: "auction" });
  await db.patch("auction_state", "id=eq.true", { default_timer_seconds: 30, current_lot_id: null });
}

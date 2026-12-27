export type TradeStatus = "open" | "accepted" | "ignored" | "withdrawn" | "ended" | "reversed";
export interface Trade {
  id: number;
  from_id: string;
  to_id: string;
  from_lakh: number;
  to_lakh: number;
  /** What `from` pays because it gets the more expensive players; below zero, `to` pays. The two amounts above come on top. */
  diff_lakh: number;
  status: TradeStatus;
  created_at: string;
  ends_at: string;
  answered_at: string | null;
  reversed_at: string | null;
  players: { id: number; name: string; giver_id: string }[];
}
export interface TradesView {
  open: boolean;
  trades: Trade[];
}

/** What one side of a trade hands over. */
export const gives = (t: Trade, side: "from" | "to") => ({
  players: t.players.filter((p) => p.giver_id === (side === "from" ? t.from_id : t.to_id)).map((p) => p.name),
  lakh: side === "from" ? t.from_lakh : t.to_lakh,
  diff: Math.max(0, side === "from" ? t.diff_lakh : -t.diff_lakh),
});

export interface Replacement {
  id: number;
  participant_id: string;
  status: "open" | "approved" | "declined" | "withdrawn" | "reversed";
  out: string;
  in: string;
  created_at: string;
  decided_at: string | null;
  reversed_at: string | null;
}

export interface Side {
  code: string;
  purse: number;
  squad: number;
  overseas: number;
  /** Players picked to go. */
  out: { is_overseas: boolean; price: number }[];
  /** Money typed in, in lakh. Null when it can't be read. */
  money: number | null;
}

/** Swapped players are worth their prices: what `me` pays for the difference, below zero when `them` pays. Money for a player has none. */
export const priceDifference = (me: Pick<Side, "out">, them: Pick<Side, "out">): number => {
  const worth = (s: Pick<Side, "out">) => s.out.reduce((n, p) => n + p.price, 0);
  return me.out.length && them.out.length ? worth(them) - worth(me) : 0;
};

/** Why this offer can't be sent, or null. The database checks the same things again. */
export function tradeProblem(me: Side, them: Side, max = { squad: 25, overseas: 8 }): string | null {
  if (!me.out.length && !them.out.length) return "Pick at least one player.";
  if (me.money === null || them.money === null) return "Type the money in crore, like 2 or 0.5.";
  if (me.money && them.money) return "Only one team can add money.";
  for (const s of [me, them]) if (!s.out.length && !s.money) return `${s.code} gives nothing yet. Add a player or money.`;
  const net = me.money - them.money + priceDifference(me, them);
  for (const [s, pays] of [[me, net], [them, -net]] as const) if (pays > s.purse) return `${s.code} would pay ₹${pays / 100} Cr and has only ₹${s.purse / 100} Cr left.`;
  for (const [s, o] of [[me, them], [them, me]]) {
    const over = (l: { is_overseas: boolean }[]) => l.filter((p) => p.is_overseas).length;
    if (o.out.length > s.out.length && s.squad - s.out.length + o.out.length > max.squad) return `${s.code} would have more than ${max.squad} players.`;
    if (over(o.out) > over(s.out) && s.overseas - over(s.out) + over(o.out) > max.overseas) return `${s.code} would have more than ${max.overseas} overseas players.`;
  }
  return null;
}

const ERRORS: Record<string, string> = {
  trades_closed: "Trades are closed while an auction is on.",
  nobody_there: "Nobody runs that team yet, so there’s no one to answer.",
  not_enough_money: "Not enough money left for this.",
  player_moved_on: "This player isn’t with that team any more.",
  squad_full: "This team would have more than 25 players.",
  too_many_overseas: "This team would have more than 8 overseas players.",
  prices_changed: "The amount isn’t right any more. Make a new offer.",
  one_side_empty: "Both teams have to give something, a player or money.",
  team_out: "This team is out of the game.",
  too_many_offers: "You have 20 open offers. Take one back first.",
  already_changed: "This offer isn’t open any more.",
  no_such_trade: "This offer isn’t open any more.",
  own_team: "That’s your own team.",
  too_fast: "That’s a lot of messages. Wait a minute.",
  player_taken: "This player already has a team.",
  already_asked: "You already asked to replace this player.",
  asked_first: "Another team asked for this player first.",
  no_team: "You need a team in this game to trade.",
  admin_only: "Only admins can do this.",
};
export function explainTrade(message: string | undefined, detail?: string | null): string {
  const text = ERRORS[message ?? ""];
  if (!text) return "That didn’t go through. Check your connection and try again.";
  return detail && detail.length < 40 ? `${detail}: ${text}` : text;
}

const FORTNIGHT = 14 * 86_400_000;
/** Monday 4 January 2027, 00:00 in India. Reminders fall on every second Monday from here. */
const FIRST_MONDAY = Date.parse("2027-01-04T00:00:00+05:30");
/** The latest reminder Monday, if the forecast is older than it. */
export function forecastReminder(loadedAt: string, now: number): number | null {
  if (now < FIRST_MONDAY) return null;
  const monday = FIRST_MONDAY + Math.floor((now - FIRST_MONDAY) / FORTNIGHT) * FORTNIGHT;
  return Date.parse(loadedAt) < monday ? monday : null;
}

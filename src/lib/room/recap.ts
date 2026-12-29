export interface Purchase {
  player: string;
  role: string;
  ipl_team: string;
  is_overseas: boolean;
  participant_id: string;
  price_lakh: number;
  via: "retained" | "marquee" | "auction" | "rtm";
}
export interface Spend {
  participant_id: string;
  total: number;
  retained: number;
  bought: number;
  players: number;
}

/** The dearest auction buys. Retentions had fixed prices, so they don't compete here. */
export const biggest = (all: Purchase[], n: number) =>
  all.filter((p) => p.via !== "retained").sort((a, b) => b.price_lakh - a.price_lakh || a.player.localeCompare(b.player)).slice(0, n);

export function spending(all: Purchase[]): Spend[] {
  const by = new Map<string, Spend>();
  for (const p of all) {
    const s = by.get(p.participant_id) ?? { participant_id: p.participant_id, total: 0, retained: 0, bought: 0, players: 0 };
    s.total += p.price_lakh;
    s[p.via === "retained" ? "retained" : "bought"] += p.price_lakh;
    s.players++;
    by.set(p.participant_id, s);
  }
  return [...by.values()].sort((a, b) => b.total - a.total);
}

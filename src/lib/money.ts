/**
 * Money is integer lakhs everywhere (1 Cr = 100 lakh), as in the database.
 * These helpers only format and parse; the database decides what is legal.
 */
export const LAKH_PER_CR = 100;

/** 650 -> "6.5", 30 -> "0.3", 1225 -> "12.25". */
export function crore(lakh: number): string {
  return (lakh / LAKH_PER_CR).toFixed(2).replace(/\.?0+$/, "");
}

/** 650 -> "₹6.5 Cr". */
export function formatCr(lakh: number): string {
  return `₹${crore(lakh)} Cr`;
}

/**
 * Parses what a player types into the custom bid box, in crore.
 * Accepts "6.5", "6.50", " 7 ", "₹7", "7cr". Returns lakhs, or null if it is not a valid amount.
 */
export function parseCrInput(input: string): number | null {
  const cleaned = input.trim().toLowerCase().replace(/^₹/, "").replace(/\s*cr$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const lakh = Number(whole) * LAKH_PER_CR + Number(frac.padEnd(2, "0"));
  return lakh > 0 ? lakh : null;
}

/** One rung of the bidding ladder: from this price upwards, raise by this much. */
export interface BidStep {
  from_lakh: number;
  step_lakh: number;
}

/** Same rule as the database's _min_next_bid(): the opening bid is the base price. */
export function minNextBid(currentLakh: number | null, baseLakh: number, steps: BidStep[]): number {
  if (currentLakh === null) return baseLakh;
  const rung = steps.filter((s) => s.from_lakh <= currentLakh).sort((a, b) => b.from_lakh - a.from_lakh)[0];
  return currentLakh + (rung?.step_lakh ?? 1);
}

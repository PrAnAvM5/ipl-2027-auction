/** One match in CricketData's list of a series. */
export interface Listed { id: string; name: string; dateTimeGMT: string; matchEnded?: boolean }

const HOUR = 3_600_000;
/** An empty or half-filled card is asked for again, but not for ever: each time costs 10 of the 100 requests a day. */
export const TRIES = 3;

/** The finished matches of the last three days whose scorecard is still missing, oldest first. */
export function toFetch(list: Listed[], now: number, have: (id: string) => boolean, tries: Record<string, number>): Listed[] {
  const start = (m: Listed) => Date.parse(`${m.dateTimeGMT.replace(/Z$/, "")}Z`);
  return list
    .filter((m) => m.matchEnded && start(m) < now - 2 * HOUR && start(m) > now - 72 * HOUR && !have(m.id) && (tries[m.id] ?? 0) < TRIES)
    .sort((a, b) => start(a) - start(b));
}

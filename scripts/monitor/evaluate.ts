// Pure decision logic for the monitor, kept separate so it can be unit tested.

export interface HealthReport {
  db_now: number;
  phase: string;
  participants: number;
  lots_on_block: number;
  overdue_lots: number;
  squads_over_max: number;
  overseas_over_max: number;
  purse_mismatches: number;
  /** Missing on a site that runs an older release. */
  owned_in_sets?: number;
  /** Real IPL matches without points after 12 hours, or not final after 5 days. */
  late_matches?: number;
  incomplete_matches?: number;
}

export interface Thresholds {
  maxLatencyMs: number;
  maxClockSkewMs: number;
}

// GitHub's runners are in the US and often reopen the connection to Mumbai (~1000 ms); a reused one
// takes ~280 ms. We judge the fastest of several calls: if even that is slow, the database is slow.
export const DEFAULT_THRESHOLDS: Thresholds = { maxLatencyMs: 1000, maxClockSkewMs: 5000 };
export const WARM_CALLS = 6;

export function evaluate(
  report: HealthReport,
  latencyMs: number,
  localNowMs: number,
  t: Thresholds = DEFAULT_THRESHOLDS,
): string[] {
  const problems: string[] = [];
  if (latencyMs > t.maxLatencyMs) problems.push(`Database round trip took ${latencyMs} ms (limit ${t.maxLatencyMs} ms).`);
  if (Math.abs(localNowMs - report.db_now) > t.maxClockSkewMs + latencyMs)
    problems.push(`Database clock differs from the monitor by ${Math.abs(localNowMs - report.db_now)} ms.`);
  if (report.overdue_lots > 0) problems.push(`${report.overdue_lots} running lot(s) are over a minute past their timer.`);
  if (report.lots_on_block > 1) problems.push(`${report.lots_on_block} lots are on the block at once (max 1).`);
  if (report.squads_over_max > 0) problems.push(`${report.squads_over_max} squad(s) are over the maximum size.`);
  if (report.overseas_over_max > 0) problems.push(`${report.overseas_over_max} squad(s) are over the overseas limit.`);
  if (report.purse_mismatches > 0) problems.push(`${report.purse_mismatches} purse(s) do not match their ledger.`);
  if ((report.owned_in_sets ?? 0) > 0) problems.push(`${report.owned_in_sets} player(s) with a team are still waiting in an auction set.`);
  if ((report.late_matches ?? 0) > 0) problems.push(`${report.late_matches} IPL match(es) still wait for points. See Manage, Season.`);
  if ((report.incomplete_matches ?? 0) > 0) problems.push(`${report.incomplete_matches} IPL match(es) have fewer than eleven players of a team.`);
  return problems;
}

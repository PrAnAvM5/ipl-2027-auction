/**
 * Dream11's T20 points, worked out from one Cricsheet ball-by-ball file.
 * Values: https://www.dream11.com/games/point-system (checked 2026-12-23). There is no captain or
 * vice-captain in this league, and nothing in a Super Over counts.
 */
export interface Delivery {
  batter: string;
  bowler: string;
  runs: { batter: number; extras: number; total: number; non_boundary?: boolean };
  extras?: Partial<Record<"wides" | "noballs" | "byes" | "legbyes" | "penalty", number>>;
  wickets?: { kind: string; player_out: string; fielders?: { name?: string; substitute?: boolean }[] }[];
}
export interface CricsheetMatch {
  meta: { revision: number; created: string };
  info: {
    dates: string[];
    season: string | number;
    teams: string[];
    event?: { name?: string; match_number?: number; stage?: string };
    outcome: { result?: string; winner?: string };
    players: Record<string, string[]>;
    registry: { people: Record<string, string> };
  };
  innings: { team: string; super_over?: boolean; overs?: { over: number; deliveries: Delivery[] }[] }[];
}

export interface Line {
  /** Cricsheet's permanent id for the player. */
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: boolean;
  legal_balls: number;
  conceded: number;
  dots: number;
  maidens: number;
  wickets: number;
  bowled_lbw: number;
  catches: number;
  stumpings: number;
  direct_run_outs: number;
  shared_run_outs: number;
}

const BOWLERS_WICKET = new Set(["bowled", "lbw", "caught", "caught and bowled", "stumped", "hit wicket"]);
const NOT_A_DISMISSAL = new Set(["retired hurt", "retired not out"]);

/** What each player did. Everyone who took part is listed, even if they never batted or bowled. */
export function statLines(m: CricsheetMatch): Line[] {
  const lines = new Map<string, Line>();
  for (const name of Object.values(m.info.players).flat()) {
    lines.set(name, {
      id: m.info.registry.people[name], name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, legal_balls: 0, conceded: 0,
      dots: 0, maidens: 0, wickets: 0, bowled_lbw: 0, catches: 0, stumpings: 0, direct_run_outs: 0, shared_run_outs: 0,
    });
  }
  const of = (name: string) => {
    const l = lines.get(name);
    if (!l) throw new Error(`${name} is in the deliveries but not in the teams`);
    return l;
  };

  for (const inn of m.innings) {
    if (inn.super_over) continue;
    for (const over of inn.overs ?? []) {
      const spell = new Map<string, { legal: number; conceded: number }>();
      for (const d of over.deliveries) {
        const x = d.extras ?? {};
        const bat = of(d.batter);
        const bowl = of(d.bowler);
        const legal = !x.wides && !x.noballs;
        const conceded = d.runs.batter + (x.wides ?? 0) + (x.noballs ?? 0); // byes and leg byes aren't the bowler's
        bat.runs += d.runs.batter;
        if (!x.wides) bat.balls++;
        if (d.runs.batter === 4 && !d.runs.non_boundary) bat.fours++;
        if (d.runs.batter === 6 && !d.runs.non_boundary) bat.sixes++;
        bowl.conceded += conceded;
        if (legal) bowl.legal_balls++;
        if (legal && conceded === 0) bowl.dots++;
        const s = spell.get(d.bowler) ?? { legal: 0, conceded: 0 };
        spell.set(d.bowler, { legal: s.legal + (legal ? 1 : 0), conceded: s.conceded + conceded });

        for (const w of d.wickets ?? []) {
          if (NOT_A_DISMISSAL.has(w.kind)) continue;
          of(w.player_out).out = true;
          if (BOWLERS_WICKET.has(w.kind)) bowl.wickets++;
          if (w.kind === "bowled" || w.kind === "lbw") bowl.bowled_lbw++;
          if (w.kind === "caught and bowled") bowl.catches++;
          // An ordinary substitute fielder earns nothing, but he did touch the ball.
          const fielders = w.fielders ?? [];
          const credit = (f: (typeof fielders)[number], k: "catches" | "stumpings" | "direct_run_outs" | "shared_run_outs") => {
            if (f.name && !f.substitute) of(f.name)[k]++;
          };
          if (w.kind === "caught" && fielders[0]) credit(fielders[0], "catches");
          if (w.kind === "stumped" && fielders[0]) credit(fielders[0], "stumpings");
          if (w.kind === "run out") {
            if (fielders.length === 1) credit(fielders[0], "direct_run_outs");
            else fielders.slice(-2).forEach((f) => credit(f, "shared_run_outs"));
          }
        }
      }
      for (const [name, s] of spell) if (s.legal === 6 && s.conceded === 0) of(name).maidens++;
    }
  }
  return [...lines.values()];
}

/** Rates are compared the way they are printed on a scorecard: to two decimals. */
const round2 = (n: number) => Math.round(n * 100) / 100;

function strikeRatePoints(sr: number): number {
  if (sr > 170) return 6;
  if (sr > 150) return 4;
  if (sr >= 130) return 2;
  if (sr > 70) return 0;
  if (sr >= 60) return -2;
  return sr >= 50 ? -4 : -6;
}

function economyPoints(e: number): number {
  if (e < 5) return 6;
  if (e < 6) return 4;
  if (e <= 7) return 2;
  if (e < 10) return 0;
  if (e <= 11) return -2;
  return e <= 12 ? -4 : -6;
}

export type Breakdown = Partial<Record<
  | "lineup" | "runs" | "boundaries" | "milestone" | "duck" | "strike_rate" | "wickets" | "bowled_lbw" | "wicket_bonus"
  | "dots" | "maidens" | "economy" | "catches" | "stumpings" | "run_outs", number>>;

/** Points for one player. Bowlers are excused from ducks and strike rate, so the role matters. */
export function score(l: Line, role: string): { points: number; breakdown: Breakdown } {
  const bowler = role === "Bowler";
  const all: Breakdown = {
    lineup: 4,
    runs: l.runs,
    boundaries: l.fours * 4 + l.sixes * 6,
    milestone: l.runs >= 100 ? 16 : l.runs >= 75 ? 12 : l.runs >= 50 ? 8 : l.runs >= 25 ? 4 : 0, // only the highest counts
    duck: l.out && l.runs === 0 && !bowler ? -2 : 0,
    strike_rate: l.balls >= 10 && !bowler ? strikeRatePoints(round2((l.runs / l.balls) * 100)) : 0,
    wickets: l.wickets * 30,
    bowled_lbw: l.bowled_lbw * 8,
    wicket_bonus: l.wickets >= 5 ? 12 : l.wickets === 4 ? 8 : l.wickets === 3 ? 4 : 0,
    dots: l.dots,
    maidens: l.maidens * 12,
    economy: l.legal_balls >= 12 ? economyPoints(round2((l.conceded / l.legal_balls) * 6)) : 0,
    catches: l.catches * 8 + (l.catches >= 3 ? 4 : 0),
    stumpings: l.stumpings * 12,
    run_outs: l.direct_run_outs * 12 + l.shared_run_outs * 6,
  };
  const breakdown = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== 0)) as Breakdown;
  return { points: Object.values(breakdown).reduce((a, b) => a + b, 0), breakdown };
}

import { FRANCHISES } from "./franchises.ts";

export interface KnownPlayer {
  id: number;
  name: string;
  is_overseas: boolean;
}
export type Via = "retained" | "marquee" | "auction" | "rtm";
export interface ResultRow {
  line: number;
  player: KnownPlayer;
  team: string;
  price_lakh: number;
  via: Via;
  /** What was typed, when it wasn't exactly our spelling, so a person can check the match. */
  typed: string | null;
}
export interface Parsed {
  rows: ResultRow[];
  problems: { line: number; text: string }[];
}

const plain = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function teamOf(cell: string): string | null {
  const c = plain(cell);
  return FRANCHISES.find((f) => plain(f.code) === c || plain(f.name) === c)?.code ?? null;
}

/** "14.5", "₹14.5 Cr", "30L", "30 lakh" -> lakhs. A bare number means crore. */
export function parsePrice(cell: string): number | null {
  const m = cell.trim().toLowerCase().replace(/[₹,\s]/g, "").match(/^(\d+(?:\.\d+)?)(cr|crore|crores|l|lakh|lakhs)?$/);
  if (!m) return null;
  const lakh = Number(m[1]) * (m[2]?.startsWith("l") ? 1 : 100);
  return Math.abs(lakh - Math.round(lakh)) < 1e-6 ? Math.round(lakh) : null;
}

export function viaOf(cell: string): Via | null {
  const c = plain(cell);
  if (/^(retained|retention|retain)$/.test(c)) return "retained";
  if (/^marquee( set)?$/.test(c)) return "marquee";
  if (/^(rtm|right to match)$/.test(c)) return "rtm";
  if (/^(auction|main auction|bought|sold)$/.test(c)) return "auction";
  return null;
}

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++)
      next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Finds the player meant by a typed name. Only accepts a different spelling when exactly one player fits. */
export function matchPlayer(typed: string, players: KnownPlayer[]): { player: KnownPlayer; exact: boolean } | { near: string[] } {
  const t = plain(typed);
  const exact = players.find((p) => plain(p.name) === t);
  if (exact) return { player: exact, exact: true };
  const squash = (s: string) => plain(s).replace(/ /g, "");
  const same = players.filter((p) => squash(p.name) === squash(typed)); // "Surya Kumar Yadav"
  if (same.length === 1) return { player: same[0], exact: false };
  const words = t.split(" ").filter(Boolean);
  const partial = players.filter((p) => {
    const have = plain(p.name).split(" ");
    // Initials count: "R Gaikwad" fits "Ruturaj Gaikwad". The surname must be complete.
    return words.length > 1 && have.at(-1) === words.at(-1) && words.every((w) => have.some((h) => h === w || (w.length === 1 && h[0] === w)));
  });
  if (partial.length === 1) return { player: partial[0], exact: false };
  const ranked = players.map((p) => ({ p, d: distance(t, plain(p.name)) })).sort((a, b) => a.d - b.d);
  if (t.length >= 6 && ranked[0]?.d <= 2 && ranked[1]?.d > ranked[0].d + 1) return { player: ranked[0].p, exact: false };
  return { near: ranked.filter((x) => x.d <= Math.max(4, t.length / 2)).slice(0, 2).map((x) => x.p.name) };
}

const HEADERS: [RegExp, "name" | "team" | "price" | "via" | "skip"][] = [
  [/^(player|player name|name|cricketer)$/, "name"],
  [/^(team|bought by|sold to|owner|buyer|franchise)$/, "team"],
  [/^(price|price cr|cost|amount|sold price|bid|value|final price)$/, "price"],
  [/^(how|type|via|acquired|status)$/, "via"],
];

/** Reads rows pasted from a spreadsheet: one player per line, in any column order. */
export function parseResults(text: string, players: KnownPlayer[], teams: string[]): Parsed {
  const rows: ResultRow[] = [];
  const problems: Parsed["problems"] = [];
  let columns: Record<string, number> | null = null;

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    if (!raw.trim()) return;
    const cells = raw.split(raw.includes("\t") ? "\t" : /[,;|]/).map((c) => c.trim());
    if (!rows.length && !problems.length && !columns) {
      const found: Record<string, number> = {};
      cells.forEach((c, k) => {
        const h = HEADERS.find(([re]) => re.test(plain(c)));
        if (h && found[h[1]] === undefined) found[h[1]] = k;
      });
      if (found.name !== undefined && found.team !== undefined && found.price !== undefined) {
        columns = found;
        return;
      }
    }

    let name: string | undefined, teamCell: string | undefined, priceCell: string | undefined, viaCell: string | undefined;
    if (columns) {
      const at = (k: string) => (columns![k] === undefined ? undefined : cells[columns![k]]);
      [name, teamCell, priceCell, viaCell] = [at("name"), at("team"), at("price"), at("via")];
    } else {
      const left = cells.filter(Boolean);
      const take = (fits: (c: string) => boolean) => left.filter(fits);
      const teamCells = take((c) => teamOf(c) !== null);
      const priceCells = take((c) => parsePrice(c) !== null);
      if (teamCells.length > 1 || priceCells.length > 1)
        return void problems.push({ line, text: "Can’t tell which column is which. Add a first line: Player, Team, Price." });
      [teamCell, priceCell] = [teamCells[0], priceCells[0]];
      viaCell = take((c) => viaOf(c) !== null)[0];
      name = left.filter((c) => c !== teamCell && c !== priceCell && c !== viaCell).sort((a, b) => b.length - a.length)[0];
    }

    const team = teamCell ? teamOf(teamCell) : null;
    const price = priceCell ? parsePrice(priceCell) : null;
    if (!name) return void problems.push({ line, text: "No player name." });
    if (!team) return void problems.push({ line, text: `${name}: ${teamCell ? `“${teamCell}” isn’t a team` : "no team"}.` });
    if (!teams.includes(team)) return void problems.push({ line, text: `${name}: ${team} isn’t in this league.` });
    if (price === null) return void problems.push({ line, text: `${name}: ${priceCell ? `can’t read the price “${priceCell}”` : "no price"}.` });
    if (price > 12000) return void problems.push({ line, text: `${name}: ₹${price / 100} Cr is more than a whole purse. Prices should be in crore.` });
    const m = matchPlayer(name, players);
    if (!("player" in m))
      return void problems.push({ line, text: `${name}: not in the IPL 2027 list.${m.near.length ? ` Did you mean ${m.near.join(" or ")}?` : ""}` });
    const earlier = rows.find((r) => r.player.id === m.player.id);
    if (earlier) return void problems.push({ line, text: `${m.player.name} is already on line ${earlier.line} (${earlier.team}).` });
    rows.push({ line, player: m.player, team, price_lakh: price, via: (viaCell && viaOf(viaCell)) || "auction", typed: m.exact ? null : name });
  });
  return { rows, problems };
}

export interface TeamTotal {
  team: string;
  players: number;
  overseas: number;
  spent: number;
  problem: string | null;
  short: boolean;
}

export function totals(rows: ResultRow[], teams: string[]): TeamTotal[] {
  return teams.map((team) => {
    const mine = rows.filter((r) => r.team === team);
    const overseas = mine.filter((r) => r.player.is_overseas).length;
    const spent = mine.reduce((n, r) => n + r.price_lakh, 0);
    const problem = spent > 12000 ? "over ₹120 Cr" : mine.length > 25 ? "more than 25 players" : overseas > 8 ? "more than 8 overseas" : null;
    return { team, players: mine.length, overseas, spent, problem, short: mine.length < 18 };
  });
}

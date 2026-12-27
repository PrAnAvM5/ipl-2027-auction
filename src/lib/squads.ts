import { FRANCHISES } from "./franchises.ts";
import { type KnownPlayer, matchPlayer, parsePrice, parseResults, type Via, viaOf } from "./results.ts";

export interface SquadPlayer extends KnownPlayer {
  is_capped: boolean;
}
export interface LoadedPlayer {
  player: SquadPlayer;
  via: Via;
  /** Null only for a retained player whose price wasn't given: the fixed price applies. */
  price_lakh: number | null;
  typed: string | null;
}
export interface LoadedTeam {
  code: string;
  rtm: number | null;
  players: LoadedPlayer[];
}
export interface SquadFile {
  teams: LoadedTeam[];
  marquee: SquadPlayer[] | null;
  problems: string[];
}

const CAPPED = [1800, 1400, 1100, 1800, 1400];
/** What each retained player costs by the rules, from his place in the list. */
export function retentionPrices(players: { is_capped: boolean }[]): number[] {
  let capped = 0;
  return players.map((p) => (p.is_capped ? (CAPPED[capped++] ?? CAPPED[4]) : 400));
}

/** What a team may still take back with RTM, in words. Retained and RTM players share the limits: 6 in all, 5 capped, 2 uncapped. */
export function rtmLeft(cards: number, kept: { is_capped: boolean }[]): string {
  if (cards <= 0) return "no RTM cards";
  const capped = kept.filter((p) => p.is_capped).length;
  const [c, u] = [Math.min(cards, 5 - capped), Math.min(cards, 2 - (kept.length - capped))];
  return `${cards} RTM card${cards === 1 ? "" : "s"}, for at most ${c} capped and ${u} uncapped player${u === 1 ? "" : "s"}`;
}

const codeOf = (s: string) => {
  const t = s.trim().toLowerCase();
  return FRANCHISES.find((f) => f.code.toLowerCase() === t || f.name.toLowerCase() === t)?.code ?? null;
};
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const pick = (o: Record<string, unknown>, ...keys: string[]) => {
  for (const [k, v] of Object.entries(o)) if (keys.includes(k.toLowerCase().replace(/[^a-z]/g, "")) && v !== null && v !== "") return v;
  return undefined;
};

/**
 * Reads squads from a JSON file or from pasted spreadsheet rows. AI tools vary the shape a little, so
 * {"teams": {"CSK": {"players": []}}}, {"CSK": []} and [{"team": "CSK", ...}] all work. Nothing is guessed
 * silently: whatever can't be read is listed.
 */
export function readSquads(text: string, players: SquadPlayer[], teams: string[]): SquadFile {
  const out: SquadFile = { teams: [], marquee: null, problems: [] };
  const inner = text.match(/```(?:json)?\s*([\s\S]*?)```/)?.[1] ?? text;
  const src = inner.trim();
  if (!src) return out;
  const known = new Map(players.map((p) => [p.id, p]));
  const seen = new Map<number, string>();
  const teamFor = (code: string) => {
    let t = out.teams.find((x) => x.code === code);
    if (!t) out.teams.push((t = { code, rtm: null, players: [] }));
    return t;
  };

  if (!/^[[{]/.test(src)) {
    const { rows, problems } = parseResults(src, players, teams);
    for (const r of rows) teamFor(r.team).players.push({ player: known.get(r.player.id)!, via: r.via, price_lakh: r.price_lakh, typed: r.typed });
    out.problems = problems.map((p) => `Line ${p.line}: ${p.text}`);
    return out;
  }

  let data: unknown;
  try {
    data = JSON.parse(src);
  } catch {
    out.problems.push("This isn’t complete JSON. Copy the whole text again, from the first { to the last }.");
    return out;
  }

  const add = (teamName: string, raw: unknown, assumed?: Via) => {
    const code = codeOf(teamName);
    if (!code || !teams.includes(code)) return void out.problems.push(`“${teamName}” isn’t a team in this game.`);
    const team = teamFor(code);
    const o = typeof raw === "string" ? { name: raw } : raw;
    const name = isObj(o) ? pick(o, "name", "player", "playername") : undefined;
    if (!isObj(o) || typeof name !== "string") return void out.problems.push(`${code}: a player without a name.`);
    const m = matchPlayer(name, players);
    if (!("player" in m)) return void out.problems.push(`${code}, ${name}: not in the IPL 2027 list.${m.near.length ? ` Did you mean ${m.near.join(" or ")}?` : ""}`);
    const player = known.get(m.player.id)!;
    if (seen.has(player.id)) return void out.problems.push(`${player.name} is in the file twice (${[...new Set([seen.get(player.id)!, code])].join(" and ")}).`);
    const type = pick(o, "type", "how", "via", "acquired", "status");
    const via = type === undefined ? (pick(o, "retained") === true ? "retained" : (assumed ?? "auction")) : viaOf(String(type));
    if (!via) return void out.problems.push(`${code}, ${player.name}: “${type}” should be retained, marquee, auction or rtm.`);
    const cost = pick(o, "price", "pricecr", "cost", "amount", "soldprice");
    const lakh = cost === undefined ? null : parsePrice(String(cost));
    if (cost !== undefined && lakh === null) return void out.problems.push(`${code}, ${player.name}: can’t read the price “${cost}”.`);
    if (lakh !== null && lakh > 12000) return void out.problems.push(`${code}, ${player.name}: ₹${lakh / 100} Cr is more than a whole purse. Prices should be in crore.`);
    if (lakh === null && via !== "retained") return void out.problems.push(`${code}, ${player.name}: no price.`);
    seen.set(player.id, code);
    team.players.push({ player, via, price_lakh: lakh, typed: m.exact ? null : name });
  };

  if (Array.isArray(data)) {
    for (const x of data) add(isObj(x) ? String(pick(x, "team", "owner", "franchise", "soldto") ?? "") : "", x);
    return out;
  }
  const root = data as Record<string, unknown>;
  const group = pick(root, "teams", "squads", "retentions");
  const assumed: Via | undefined = group !== undefined && group === pick(root, "retentions") ? "retained" : undefined;
  const all = group ?? Object.fromEntries(Object.entries(root).filter(([k]) => codeOf(k)));
  if (Array.isArray(all)) {
    for (const x of all) {
      const name = isObj(x) ? String(pick(x, "team", "name", "code", "franchise") ?? "") : "";
      const list = isObj(x) ? pick(x, "players", "squad") : undefined;
      if (Array.isArray(list)) list.forEach((p) => add(name, p, assumed));
      else add(isObj(x) ? String(pick(x, "team", "franchise") ?? "") : "", x, assumed);
    }
  } else if (isObj(all)) {
    for (const [name, value] of Object.entries(all)) {
      const code = codeOf(name);
      if (!code || !teams.includes(code)) {
        out.problems.push(`“${name}” isn’t a team in this game.`);
        continue;
      }
      const t = teamFor(code);
      if (Array.isArray(value)) value.forEach((p) => add(name, p, assumed));
      else if (isObj(value)) {
        const rtm = pick(value, "rtm", "rtmcards");
        if (rtm !== undefined) {
          if (Number.isInteger(rtm) && (rtm as number) >= 0 && (rtm as number) <= 6) t.rtm = rtm as number;
          else out.problems.push(`${code}: RTM cards should be a number from 0 to 6.`);
        }
        for (const [key, how] of [["players", assumed], ["squad", assumed], ["retained", "retained"], ["retentions", "retained"], ["marquee", "marquee"], ["auction", "auction"], ["bought", "auction"]] as const) {
          const list = pick(value, key);
          if (Array.isArray(list)) list.forEach((p) => add(name, p, how));
        }
      } else out.problems.push(`${code}: no list of players.`);
    }
  }
  const marquee = pick(root, "marquee");
  if (Array.isArray(marquee)) {
    out.marquee = [];
    for (const n of marquee) {
      const m = matchPlayer(String(isObj(n) ? pick(n, "name", "player") : n), players);
      if ("player" in m) out.marquee.push(known.get(m.player.id)!);
      else out.problems.push(`Marquee list, ${String(n)}: not in the IPL 2027 list.`);
    }
  }
  if (!out.teams.length && !out.marquee && !out.problems.length) out.problems.push("There are no teams in this file.");
  return out;
}

export interface TeamCheck {
  code: string;
  players: number;
  retained: number;
  overseas: number;
  left: number;
  problem: string | null;
}
/** What each team in the file will look like, with fixed retention prices filled in. */
export function checkTeams(file: SquadFile): TeamCheck[] {
  return file.teams.map(({ code, players }) => {
    const kept = players.filter((p) => p.via === "retained");
    const fixed = retentionPrices(kept.map((p) => p.player));
    const spent = players.filter((p) => p.via !== "retained").reduce((n, p) => n + (p.price_lakh ?? 0), 0) + kept.reduce((n, p, i) => n + (p.price_lakh ?? fixed[i]), 0);
    const overseas = players.filter((p) => p.player.is_overseas).length;
    const problem = spent > 12000 ? "over ₹120 Cr" : players.length > 25 ? "more than 25 players" : overseas > 8 ? "more than 8 overseas" : kept.length > 6 ? "more than 6 retained" : null;
    return { code, players: players.length, retained: kept.length, overseas, left: 12000 - spent, problem };
  });
}

/** What the database takes. */
export const toLoad = (f: SquadFile) => ({
  teams: Object.fromEntries(f.teams.map((t) => [t.code, { ...(t.rtm === null ? {} : { rtm: t.rtm }), players: t.players.map((p) => ({ player_id: p.player.id, price_lakh: p.price_lakh, via: p.via })) }])),
  ...(f.marquee ? { marquee: f.marquee.map((p) => p.id) } : {}),
});

/** Paste this into any AI chat together with the names; what comes back can be pasted into the app. */
export const AI_INSTRUCTIONS = `Turn the IPL squads I give you into JSON in exactly this format, and answer with the JSON only:

{
  "teams": {
    "CSK": {
      "players": [
        { "name": "Sanju Samson", "type": "retained", "price": 18 },
        { "name": "Suryakumar Yadav", "type": "marquee", "price": 14.5 },
        { "name": "Shivam Dube", "type": "auction", "price": 3 }
      ]
    }
  }
}

Rules:
- Team codes: ${FRANCHISES.map((f) => f.code).join(", ")}.
- "type" is "retained", "marquee", "auction" or "rtm".
- "price" is in crore. 30 lakh is 0.3. For a retained player without a price, leave "price" out.
- Keep retained players in the order I give them.
- Use full player names. Don't add, guess or leave out players. If something is unclear, ask me first.

Here are the squads:
`;

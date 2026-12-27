import { franchise } from "./franchises.ts";

/** What a drawn player looks like. Generic on purpose: nobody's real face, only his team's colours and his role. */
export interface Look {
  shirt: string;
  cap: string;
  backdrop: string;
  hair: string;
  skin: string;
  shade: string;
  beard: boolean;
  /** Degrees the sticker is stuck on askew. */
  tilt: number;
  head: "helmet" | "band" | "keeper" | "cap";
}

const CAP: Record<string, string> = { CSK: "#1f3fd6", RCB: "#14163a", KKR: "#ffd21f", SRH: "#14163a", LSG: "#ffffff", RR: "#1c2c56", GT: "#c9a24a", PBKS: "#ffffff", MI: "#e9c46a", DC: "#d3202f" };
const HEAD: Record<string, Look["head"]> = { Batter: "helmet", Bowler: "band", Wicketkeeper: "keeper", "All-rounder": "cap" };
const BACKDROPS = ["#63c7ff", "#ff8f6b", "#9fe3b4", "#ffb3d1", "#ffd21f"];
const HAIR = ["#1d120e", "#2a1a14", "#3b261a"];
// Two near-equal tones, dealt by name and never by who someone is.
const SKIN = [["#bd7d52", "#a5683f"], ["#a86a42", "#8c5432"]];

function hash(text: string): number {
  let h = 2166136261;
  for (const c of text) h = Math.imul(h ^ c.codePointAt(0)!, 16777619);
  return h >>> 0;
}

/** The same player always gets the same sticker, on every phone and every page. */
export function lookOf(name: string, role?: string | null, code?: string | null): Look {
  const h = hash(name);
  const shirt = (code && franchise(code)?.colour) || "#8b93b8";
  const [skin, shade] = SKIN[(h >>> 3) % SKIN.length];
  const cap = (code && CAP[code]) || "#14163a";
  const backdrops = BACKDROPS.filter((b) => b.toLowerCase() !== shirt.toLowerCase() && b !== cap); // a yellow shirt or cap never sinks into yellow
  return {
    shirt, cap, skin, shade,
    backdrop: backdrops[(h >>> 7) % backdrops.length],
    hair: HAIR[(h >>> 11) % HAIR.length],
    beard: (h >>> 15) % 3 !== 0,
    tilt: [-1.2, 0.8, -0.5, 1.2][(h >>> 19) % 4],
    head: HEAD[role ?? ""] ?? "cap",
  };
}

/** "Suryakumar Yadav" is written on two lines, so nobody is just "Sharma". */
export function splitName(name: string): { first: string; last: string } {
  // "de Kock" and "van der Dussen" stay together.
  const at = name.trim().search(/ (?:(?:de|du|da|van|von|der|den) )*\S+$/i);
  return at < 0 ? { first: "", last: name.trim() } : { first: name.slice(0, at).trim(), last: name.slice(at + 1).trim() };
}

/** One word for the smallest places: the last name, or the first one when that is a lot shorter. */
export function shortName(name: string): string {
  const { first, last } = splitName(name);
  return last.length > 7 && first && first.length < last.length ? first : last;
}

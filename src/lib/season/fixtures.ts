import { FRANCHISES } from "../franchises.ts";

export interface Fixture {
  match_no: number;
  home: string;
  away: string;
  /** With India's +05:30, because fixture lists are always in Indian time. */
  starts_at: string;
  venue: string;
}

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const teamOf = (s: string): string | null => FRANCHISES.find((f) => plain(f.code) === plain(s) || plain(f.name) === plain(s))?.code ?? null;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** "27 Mar 2027", "Sat, Mar 27", "27/03/2027" (day first) or "2027-03-27". No year means 2027. */
export function parseDate(s: string): string | null {
  const t = s.trim().toLowerCase();
  let y = 2027, m = 0, d = 0;
  let x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (x) [y, m, d] = [+x[1], +x[2], +x[3]];
  else if ((x = t.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}))?$/))) [d, m, y] = [+x[1], +x[2], +(x[3] ?? 2027)];
  else {
    const month = MONTHS.findIndex((k) => new RegExp(`\\b${k}[a-z]*\\b`).test(t));
    const day = t.match(/\b(\d{1,2})(?:st|nd|rd|th)?\b/);
    if (month < 0 || !day) return null;
    [m, d, y] = [month + 1, +day[1], +(t.match(/\b(20\d\d)\b/)?.[1] ?? 2027)];
  }
  const real = new Date(Date.UTC(y, m - 1, d));
  return real.getUTCMonth() === m - 1 && real.getUTCDate() === d ? `${y}-${two(m)}-${two(d)}` : null;
}

/** "7:30 PM", "3.30pm", "19:30", with or without "IST". */
export function parseTime(s: string): string | null {
  const x = s.trim().toLowerCase().replace(/\s*ist$/, "").match(/^(\d{1,2})[:.](\d{2})\s*(am|pm)?$/);
  if (!x || +x[2] > 59) return null;
  const h = x[3] ? (+x[1] % 12) + (x[3] === "pm" ? 12 : 0) : +x[1];
  return h > 23 || (x[3] && (+x[1] < 1 || +x[1] > 12)) ? null : `${two(h)}:${x[2]}`;
}

/** Reads a pasted fixture list: match number, date, time, two teams, and optionally the ground. */
export function parseFixtures(text: string): { rows: Fixture[]; problems: { line: number; text: string }[] } {
  const rows: Fixture[] = [];
  const problems: { line: number; text: string }[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const say = (t: string) => void problems.push({ line, text: t });
    if (!raw.trim()) return;
    // A comma inside a date ("Sat, 27 Mar") isn't a column break.
    const joined = raw.replace(/\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*,\s*/gi, "$1 ");
    const cells = joined.split(joined.includes("\t") ? "\t" : /[,;|]/).flatMap((c) => c.split(/\s+(?:vs?\.?|@)\s+/i)).map((c) => c.trim()).filter(Boolean);
    const no = cells.map((c) => c.match(/^(?:match\s*)?#?(\d{1,2})$/i)).find(Boolean)?.[1];
    const date = cells.map(parseDate).find(Boolean);
    const time = cells.map(parseTime).find(Boolean);
    const teams = cells.map(teamOf).filter((t) => t !== null);
    if (!no && !date && !teams.length) return line === 1 ? undefined : say("Can’t read this line.");
    if (!no) return say("No match number.");
    if (!date) return say(`Match ${no}: no date.`);
    if (!time) return say(`Match ${no}: no start time.`);
    if (teams.length !== 2 || teams[0] === teams[1]) return say(`Match ${no}: needs two IPL teams.`);
    if (rows.some((r) => r.match_no === +no)) return say(`Match ${no} is in the list twice.`);
    const venue = cells.filter((c) => !teamOf(c) && !parseDate(c) && !parseTime(c) && !/^(?:match\s*)?#?\d+$/i.test(c) && !/^(mon|tue|wed|thu|fri|sat|sun)[a-z]*$/i.test(c)).join(", ");
    rows.push({ match_no: +no, home: teams[0], away: teams[1], starts_at: `${date}T${time}:00+05:30`, venue });
  });
  return { rows, problems };
}

/** The same list as text, one match per line, in the form parseFixtures reads. */
export function writeFixtures(rows: { match_no: number; home: string; away: string; starts_at: string; venue: string | null }[]): string {
  return rows.map((r) => {
    const d = new Date(r.starts_at);
    const part = (o: Intl.DateTimeFormatOptions) => d.toLocaleString("en-GB", { ...o, timeZone: "Asia/Kolkata" });
    const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
    return [r.match_no, `${part({ day: "numeric" })} ${part({ month: "short" })} ${part({ year: "numeric" })}`, time, `${r.home} v ${r.away}`, r.venue?.replace(/[,;|]+/g, " ")].filter(Boolean).join(", ");
  }).join("\n");
}

/** The ten IPL franchises, in the order used across the app, with the colour used for their chip. */
export const FRANCHISES = [
  { code: "CSK", name: "Chennai Super Kings", colour: "#FFD21F" },
  { code: "MI", name: "Mumbai Indians", colour: "#1E6BD6" },
  { code: "KKR", name: "Kolkata Knight Riders", colour: "#5A2CA0" },
  { code: "RCB", name: "Royal Challengers Bengaluru", colour: "#D3202F" },
  { code: "DC", name: "Delhi Capitals", colour: "#2F6FE4" },
  { code: "SRH", name: "Sunrisers Hyderabad", colour: "#FF7A1A" },
  { code: "RR", name: "Rajasthan Royals", colour: "#F0559D" },
  { code: "PBKS", name: "Punjab Kings", colour: "#C1121F" },
  { code: "LSG", name: "Lucknow Super Giants", colour: "#2AA7D8" },
  { code: "GT", name: "Gujarat Titans", colour: "#1C2C56" },
] as const;

export type FranchiseCode = (typeof FRANCHISES)[number]["code"];

/** The eight franchises played in this league. DC and MI stay above because real players belong to them. */
export const LEAGUE_TEAMS = FRANCHISES.filter((f) => f.code !== "DC" && f.code !== "MI");

export function franchise(code: string) {
  return FRANCHISES.find((f) => f.code === code);
}

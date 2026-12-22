/** The ten IPL franchises, in the order used across the app, with the colour used for their chip. */
export const FRANCHISES = [
  { code: "CSK", name: "Chennai Super Kings", colour: "#F9CD05" },
  { code: "MI", name: "Mumbai Indians", colour: "#1E6BD6" },
  { code: "KKR", name: "Kolkata Knight Riders", colour: "#6B3FA0" },
  { code: "RCB", name: "Royal Challengers Bengaluru", colour: "#D1242F" },
  { code: "DC", name: "Delhi Capitals", colour: "#2F6FE4" },
  { code: "SRH", name: "Sunrisers Hyderabad", colour: "#F26522" },
  { code: "RR", name: "Rajasthan Royals", colour: "#EA1A85" },
  { code: "PBKS", name: "Punjab Kings", colour: "#DD1F2D" },
  { code: "LSG", name: "Lucknow Super Giants", colour: "#3B8DD8" },
  { code: "GT", name: "Gujarat Titans", colour: "#9FB4C8" },
] as const;

export type FranchiseCode = (typeof FRANCHISES)[number]["code"];

/** The eight franchises played in this league. DC and MI stay above because real players belong to them. */
export const LEAGUE_TEAMS = FRANCHISES.filter((f) => f.code !== "DC" && f.code !== "MI");

export function franchise(code: string) {
  return FRANCHISES.find((f) => f.code === code);
}

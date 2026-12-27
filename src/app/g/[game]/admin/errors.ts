const ERRORS: Record<string, string> = {
  team_exists: "That team is already in the game.",
  team_taken: "Someone already has that team.",
  team_in_use: "This team has players or messages, so it can’t be removed.",
  already_in_game: "This person already has a team in this game.",
  already_changed: "Another admin already answered this.",
  team_out: "This team is out of the game.",
  player_taken: "This player already has a new team, so the old one can’t come back.",
  season_started: "Players have been traded since, so this can’t change any more.",
  lot_in_progress: "A player is up right now. Finish that sale first.",
  auction_already_started: "The first player is already up, so the sets can’t change any more. Clear the auction to start over.",
  auction_over: "This game’s auction has already been held.",
  invalid_sets: "Choose between 1 and 20 sets.",
  no_sets: "There are no players left for this part.",
  marquee_started: "The auction has started, so the marquee list can’t change.",
  retentions_locked: "The auction has started, so retentions can’t change any more. Clear the auction to start over.",
  nothing_auctioned: "Nobody has been up yet.",
  too_many_retentions: "A team can retain at most 6 players.",
  too_many_capped: "A team can retain at most 5 capped players.",
  too_many_uncapped: "A team can retain at most 2 uncapped players.",
  player_already_owned: "This player is already in another team’s squad.",
  over_purse: "That’s more than ₹120 Cr.",
  squad_limits: "Too many players, or too many from overseas.",
  invalid_row: "This player or his price can’t be read.",
  no_such_team: "This team isn’t in the game.",
  wrong_name: "That isn’t this game’s name.",
  not_from_own_franchise: "A team can only keep players from its own IPL franchise.",
  wrong_word: "Type YES to clear the auction.",
  no_backup: "There’s nothing to go back to yet.",
  owner_only: "Only the person who runs the app can do this.",
  admin_only: "Only admins can do this.",
};

/** The database names the team or player it stumbled on in `detail`. */
export function explainAdmin(message: string | undefined, detail?: string | null): string {
  const text = ERRORS[message ?? ""];
  if (!text) return "That didn’t go through. Check your connection and try again.";
  return detail && detail.length < 40 ? `${detail}: ${text}` : text;
}

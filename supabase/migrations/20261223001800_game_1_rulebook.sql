-- The league's rulebook, as Game 1 plays it. Admins can edit it in the app afterwards.
update public.games set rulebook = $rules$## The game
- Each person runs one IPL franchise for the whole season.
- The winner is the team with the most Dream11 points after the IPL final.
- Eight teams play: CSK, GT, KKR, LSG, PBKS, RCB, RR and SRH.

## Money and squads
- Every team starts with ₹120 Cr.
- A squad is 18 to 25 players, with at most 8 overseas.
- You can spend everything. Nothing is held back for the 18-player minimum.
- Base price: ₹2 Cr for capped players and ₹0.3 Cr for uncapped players.

## Retentions
- A team can keep up to 6 players from its own IPL franchise: at most 5 capped and 2 uncapped.
- Capped players cost ₹18, 14, 11, 18 and 14 Cr, in that order.
- Uncapped players cost ₹4 Cr each.
- Once confirmed, retentions can't change.

## Auctions
- The marquee auction and the main auction are separate.
- Bids go up by ₹0.1 Cr below ₹1 Cr, by ₹0.25 Cr from ₹1 Cr and by ₹0.5 Cr from ₹4 Cr. You can also type any higher amount.
- Unsold players can come back in an accelerated round.

## Right to match (RTM)
- RTM exists only in the marquee auction. You get one card for every retention spot you didn't use.
- When a player from your franchise is sold, you have 20 seconds to use RTM.
- The buyer may then raise the price once, or keep it.
- You can match that final price and take the player, or let him go.

## Scoring
- Points follow Dream11's player points exactly, including bonuses and deductions. Negative points count.
- There is no captain or vice-captain.
- Dream11's final corrections count.
- Points go to the team that owns the player when the match is played.

## Power Surge
- Every team has 5 for the season.
- It doubles the points of all your players in one match, negative points too.
- Play it at least one hour before the match. It can't be cancelled.

## Kill Switch
- Every team has 1 for the season.
- It makes one rival player's points zero in one match, even if a Power Surge covers him.
- Play it at least one hour before the match. It can't be cancelled, and it is used up even if he doesn't play.
- Only one Kill Switch can hit the same player in the same match. The first one counts.

## Abandoned matches
- If a match is officially abandoned, its Power Surges and Kill Switches are given back.
- A delayed or shortened match doesn't count as abandoned.

## Trades
- Player-for-player trades are allowed until the Mini Auction. Both teams must agree.
- Report a trade by Sunday 11:59 PM. It counts from Monday, so Sunday's matches still belong to the old team.
- Players are worth what they were bought or retained for. The difference moves between the two purses.
- Trades for money and releases are allowed only in the window before the Mini Auction. A release refunds the original price.

## Mini Auction
- It takes place about halfway through the season.
- No points count for anyone on that calendar day. The new squads count from the next day.
- Money left over after the Mini Auction expires.

## Injury replacements
- A replacement is allowed only when a player is officially out for the whole IPL season.
- The new player costs the same as the one he replaces. If two teams want the same player, the first request wins.
$rules$ where id = 1;

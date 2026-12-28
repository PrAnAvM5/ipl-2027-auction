# Architecture

## Pieces

- **Browser** (players and host): Next.js pages. Phones and laptops.
- **Supabase Postgres**: tables plus every rule, as SQL functions.
- **Supabase Realtime**: one private channel per game, `auction:<game id>`, fed directly by database triggers.
- **Supabase Auth**: Google sign-in. A login is linked to a participant by its email address.
- **Scores job**: a scheduled GitHub Actions run (`scores.yml`) that turns Cricsheet files into Dream11 points
  (`src/lib/scoring`) and stores them. The database decides who the points belong to (`_scored` view).

## The look

`src/app/globals.css` holds every colour. A page says what it is with `data-page`, and that picks its background.
`src/components/Sticker.tsx` draws players, team badges and the squad boxes; `src/lib/sticker.ts` decides from the
name, role and team what a sticker looks like, so it is the same on every phone.

## Several games

`games` holds the games; every table that belongs to one has a `game_id`. The app sends the game in an `x-game` header,
taken from the page's address (`/g/2`). `_game()` accepts it only if the caller is in that game or owns the platform.
All rules run as the role `game_rules`, whose row-level security policies show only `_game()`'s rows. The few functions
that must see several games (`home`, invites, fixtures) are listed in `tests/db/games.test.ts`; a new one fails that test
until it is added there on purpose. Players, franchises, matches and points are shared.

When adding a table for a game: `game_id not null default _game()`, enable RLS, add the "one game at a time" policy, and
use composite foreign keys (`(game_id, participant_id)`), so a row can't point into another game.

## Why the rules are in the database

A bid is a call to `place_bid(lot, amount)`. The function locks the lot row,
checks every rule, writes the bid and returns the new lot state, all in one
transaction. Two bids at the same moment are handled one after the other, so
exactly one wins. The browser never decides anything.

Nobody can write to a table directly (row-level security plus revoked grants).
Everyone in a game can read everything in it, because squads and purses are public
within the game.

## Auction lot states

```
queued -> live -> (unsold | sold)
               \-> rtm_offer -> rtm_raise -> rtm_decide -> sold
paused can wrap live and every rtm_* state
```

- `live`: bids accepted until `deadline`. Each bid resets the timer (10, 20, 30 or 60 s).
- Timer runs out or host presses "Sold": no bids means `unsold`; otherwise RTM check.
- RTM works in the whole auction, marquee and main, also for players who come back unsold (decision 79).
- Retained and RTM players share one set of limits: 6 in all, at most 5 capped and 2 uncapped.
- An admin can cancel an RTM at any step. The buyer then pays his last bid and no card is used.
- RTM is offered when the player's real IPL franchise holder has an RTM card,
  is not the top bidder, and could legally take the player at that price.
- `rtm_offer` (20 s): holder uses RTM or not.
- `rtm_raise` (20 s): buyer may raise once.
- `rtm_decide` (20 s): holder matches (gets the player, uses a card) or passes (buyer pays the raised price,
  no card used). If the holder cannot afford the raised price, the buyer gets the player at once.
- RTM cards come from the league rules: each team gets 6 minus its number of retentions,
  set when retentions are recorded. The admin can still change them.
- Only players from the franchise's official IPL 2027 squad qualify. Players the team
  retained in the league are already owned, so they never come up for RTM.
- Any client may call `tick(lot)` when its countdown hits zero. The server only
  acts if the deadline has really passed, so calling it early or twice is harmless.

## Limits checked on every bid and RTM step

- Squad at most 25. Overseas at most 8.
- The amount cannot exceed the team's purse. Nothing is held back for the
  18-player minimum: a team with fewer than 18 players when the first IPL match starts is out.
  `squad_summary.max_bid_lakh` gives each team's highest legal bid, so the UI
  can hide bid buttons.

## Undo

Every step (lot start, bid, sale, RTM step) writes an `auction_events` row with
the lot as it was before. `admin_undo_last()` reverts the latest step: restores
the lot, removes the bid or ownership, refunds the purse and returns RTM cards.
A lot that was running comes back paused so the host can resume it.

## Real-time and latency

- Bids and chat go from the browser straight to Supabase (one network hop,
  Vercel is not in the path).
- The bidder gets the new state in the function's reply; everyone else gets it
  over the open websocket from the database trigger. Messages carry the full new
  row, so no follow-up query is needed.
- Each message includes `server_now`. Clients compute their clock offset from it
  and count down to the server's deadline, so all screens show the same time.
- Put the Supabase project and Vercel functions in the region closest to most
  players.

## Money

Integer lakhs everywhere (1 Cr = 100). No floating point.

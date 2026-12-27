# Decision log

Short records of choices that shape the project. Newest last.

| # | Date | Decision | Why | Alternatives considered |
| --- | --- | --- | --- | --- |
| 1 | 2026-12-18 | Next.js on Vercel + Supabase (Postgres, Auth, Realtime) | One free stack covering database, login, live updates and hosting | Custom Node + Socket.IO server; Firebase |
| 2 | 2026-12-18 | All game rules in Postgres functions; tables read-only to clients | One source of truth, row locks stop bid races, rules tested directly | Rules in an API server |
| 3 | 2026-12-18 | Money as integer lakhs | No floating-point rounding errors | Decimal crore values |
| 4 | 2026-12-18 | Realtime via broadcast from database on one private channel | Lowest latency, one message per change with the full row | Postgres changes subscriptions |
| 5 | 2026-12-18 | Public GitHub repo | Unlimited free Actions minutes, so hourly monitoring fits; no secrets in the repo | Private repo with monitoring every 3 hours |
| 6 | 2026-12-18 | Google sign-in | Free, no email rate limits, one tap on phones | Email magic links (free tier sends ~2 per hour), Resend SMTP, admin-set passwords |
| 7 | 2026-12-18 | Supabase and Vercel functions in Mumbai (ap-south-1 / bom1) | Most players are in India; region is the biggest factor in bid delay | Frankfurt |
| 8 | 2026-12-18 | Sentry (free plan) for browser and server errors | See the exact error, device and step when a player hits a bug | Vercel logs only |
| 9 | 2026-12-18 | Staging and production as separate free Supabase projects | Testing never touches real squads; free plan allows two projects | One project with schemas |
| 10 | 2026-12-18 | RTM is declared in a 20 s window after the timer ends, before SOLD | Bidding finishes normally, nobody is cut out early; satisfies "declare before SOLD" | Declaring at any time during bidding; both |
| 11 | 2026-12-18 | After RTM, the leading bidder may raise by any amount or keep the price | The rulebook gives one final bid but does not require a raise | Raise required by at least one step |
| 12 | 2026-12-18 | Retained players are entered by an admin, not auctioned | Fixed prices (18/14/11/18/14, 4 uncapped) are applied exactly, no fake bidding | Host and retaining team bid up to the retention price |
| 13 | 2026-12-18 | RTM eligibility depends on the player (in that franchise's official squad, not retained), so it applies in every round including the accelerated one | Owner's rule: RTM is tied to the cricketer, not the round | No RTM for unsold players |
| 14 | 2026-12-22 | Teams may spend their whole purse at any time; a team with fewer than 18 players at the end of the auction is disqualified | Owner's rule: players need freedom, and the penalty replaces the safeguard | Holding back 0.3 Cr per missing player up to 18 |
| 15 | 2026-12-22 | RTM is valid only for marquee players, so the live auction has none (replaces 13; 10 and 11 apply only if a marquee player is ever auctioned in the app) | Owner's rule; the marquee set was settled offline | RTM in every round |
| 16 | 2026-12-22 | A disqualified team (under 18 players) is out of the season | Owner's rule | Keeping the squad but scoring no points |
| 17 | 2026-12-22 | League data is readable only by accounts linked to a franchise, and emails by nobody | Anyone with a Google account can create a login | Any signed-in account can read |
| 18 | 2026-12-22 | The big button raises by 0.5 Cr at every price; smaller raises (0.25 Cr below 2 Cr) can be typed | Owner asked for +0.5 or a custom amount | Following the minimum step on the button |
| 19 | 2026-12-22 | Sold and Undo need a second tap, and carry what the host was looking at | Prevents slips, and two admins acting at once | Single tap; a pop-up |
| 20 | 2026-12-22 | Raises grow with the price: +0.1 Cr below 1 Cr, +0.25 Cr from 1 Cr, +0.5 Cr from 4 Cr (replaces 18). Any typed amount at or above the next step is allowed | Owner's choice after seeing the ladder on playauctiongame.com | The official IPL steps (0.05, 0.1, 0.2, 0.25 Cr), which need many more raises |
| 21 | 2026-12-22 | Eight teams play: DC and MI are out of the league. CSK is the main admin, SRH the second | Two owners didn't take part in the main auction | Keeping ten with two empty squads |
| 22 | 2026-12-22 | The main auction was held outside the app. An admin pastes the result, checks it, and saves it in one step; saving again replaces it until the first trade | The auction is already over; a visible check catches typing mistakes | Replaying it lot by lot; editing the database by hand |
| 23 | 2026-12-23 | A squad under 18 after the main auction is shown as short, not as out of the season, for now | Owner is keeping RCB in with 17 players | Marking the team out automatically |
| 24 | 2026-12-23 | Match scores come from Cricsheet, imported by a scheduled job; admins can enter Dream11's final figure for any player | Free, ball by ball (Dream11 pays for dot balls), permanent player ids | Live scorecard services: small, unproven, limited, and there is no IPL to test them on until March. The import is separate from the rules, so one can be added |
| 25 | 2026-12-23 | Points are stored per player; owners, Power Surge, Kill Switch and corrections are applied when the table is read | A late correction or trade never needs a recount | Storing team totals |
| 26 | 2026-12-23 | Owners play Power Surge and Kill Switch in the app, up to one hour before the start. The app posts each one in the chat | Owner's choice; the rulebook wants declarations made in the group | An admin entering them |
| 27 | 2026-12-23 | Everyone sees the pre-season team forecast; player forecasts and injury risk are visible to CSK only, and the database enforces it. The file is uploaded in the app, never committed, because this repo is public | Owner's choice | Showing everything; hiding it only in the page |
| 28 | 2026-12-23 | A dot ball is a legal ball with nothing charged to the bowler, so byes and leg byes count. One named fielder on a run-out counts as a direct hit | Dream11 doesn't define the first, and Cricsheet doesn't mark the second; both follow the scorecard | Asking an admin each time |
| 29 | 2026-12-23 | One app holds several separate games. Game 1 is the current league; Game 2 starts empty | Owner's choice | One copy of the app per game |
| 30 | 2026-12-23 | The database enforces the wall between games: rules run as the role `game_rules`, which row-level security limits to one game, and rows can only point at their own game. The page's address names the game; the database checks membership | A rule that forgets to filter by game still can't leak or change another game | Adding a game filter to every query by hand |
| 31 | 2026-12-23 | Players, fixtures and match scores are shared by all games, so only the platform owner changes them. Point corrections are per game | Loaded once; a game's admin can't affect other games | A copy per game |
| 32 | 2026-12-23 | Marquee and main auctions are two rooms, opened in any order, one at a time. RTM exists only in the marquee room | Owner's choice; both rooms spend the same purse | Both open at once |
| 33 | 2026-12-23 | Each game has a main chat that stays and an auction chat that is deleted after six hours | Owner's choice | One chat |
| 34 | 2026-12-23 | Friends join with one link per game, pick a free team, and an admin approves | Owner's choice | The admin typing in Gmail addresses |
| 35 | 2026-12-25 | A new game has all ten teams, the standard rulebook and the marquee list from the start. Teams nobody takes stay hidden | Owner's choice; setting up by hand was slow and confusing | Adding teams one by one |
| 36 | 2026-12-25 | Retentions, squads and auction results load from one file (JSON or spreadsheet rows). Only teams in the file change, and what the app saves can be loaded again | Owner's choice; an AI can make the file from a list of names | Tapping in each player |
| 37 | 2026-12-25 | Clearing an auction needs the word YES, keeps retentions, and can be undone, like a file load | Owner's choice; a mistake during a live auction must be recoverable | A two-tap button; no way back |
| 38 | 2026-12-25 | There is no "start the season" step. The stage follows from what exists, and auctions are run from the Auction page | Owner's choice | A switch an admin has to remember |
| 39 | 2026-12-25 | An admin without a team can chat, shown as "Admin", and can take a free team to bid | Running a game doesn't mean playing in it | Requiring a team |
| 40 | 2026-12-26 | Leaving a game needs an admin's yes. The team keeps its squad and becomes free | Owner's choice; nobody should drop out of an auction by accident | Leaving at once |
| 41 | 2026-12-26 | Anyone but the app's owner can delete their account at once by typing DELETE. Email, name and sign-in go, squads stay | People must be able to take their data back without asking | Waiting for an admin |
| 42 | 2026-12-26 | Google always asks which account to use | Switching accounts should be easy, also for testing | Google silently reusing the last one |
| 43 | 2026-12-26 | Signing out, privacy and deleting an account are on a Settings page, one tap from the home page | Owner's choice; a delete button doesn't belong next to the games | At the bottom of the home page |
| 44 | 2026-12-26 | Trades are player for player, uneven if both like, with money from one side if agreed. The app moves only what the two teams agreed on. No squad minimum; 25 players and 8 overseas stay the maximum | Owner's choice | Moving the price difference by itself |
| 45 | 2026-12-26 | Squads change when a trade is accepted; points switch on Monday, through the ownership dates | Rulebook; stops swapping a player before every match | Points from the next match |
| 46 | 2026-12-26 | Open offers are visible to the two teams only, not to admins, who also play. Agreed trades are visible to all | Fairness | Admins see every offer |
| 47 | 2026-12-26 | Every offer, answer and reversal is a row in trade_log with the person and the time. An admin's reversal restores squads and money, never points already earned | A trade must be checkable afterwards; loading squads can't undo one | Fixing it with a squad file |
| 48 | 2026-12-26 | Before the first match the leaderboard shows the forecast on top | Owner's choice; everyone is level on 0 | One combined list |
| 49 | 2026-12-26 | The live site is monitored through its own health page, which needs no key | Fewer settings to keep | A copy of the public key in the repository variables |
| 50 | 2026-12-26 | Chats between two teams live in their own table. In the app only those two can read them, admins included; the live signal carries no words; deleted after 30 days, or when one of the two leaves | A trade talk is private, and the next owner of a team must not find it | One chat table with a filter in the app |
| 51 | 2026-12-26 | A team asks for an injury replacement and an admin confirms the injury. Same price, so no money moves. The first request for a player blocks others until it is answered. He scores from the moment of approval | The rulebook's rule, with someone checking "officially out" | Teams swapping by themselves |
| 52 | 2026-12-26 | The live site takes scores from the Scores job over /api/scores. GitHub signs who is calling, and the site holds a key, new on every release, that can only store scores | No secret to copy by hand, and no approval every four hours | The database password in a second GitHub environment |
| 53 | 2026-12-26 | One chat button on every page holds all chats; Teams, Players and Trades are tabs under Squad; admin pages are tabs of each other; the account has one page | Fewer taps, each thing in one place | A list of everything under More |
| 54 | 2026-12-26 | Every team needs at least 18 players after a trade, also a team that is already below. Replaces the earlier choice of no minimum. Injury replacements and an admin's reversal are not trades, so they stay possible | Owner's rule, agreed with the league | No minimum after the auction |
| 55 | 2026-12-26 | The main auction is dealt at random into 1 to 20 equal sets, chosen by an admin (5 if nobody chooses). Everyone sees them before and during the auction, in playing order | Teams want to plan their purse | Sets of 25 made unseen when the room opens |
| 56 | 2026-12-26 | Sets lock when the first player is up. Until then they follow retentions and the marquee list by themselves | Changing them later would move players some teams saved money for, and break undo | Changing sets that haven't started |
| 57 | 2026-12-26 | Once an auction is over, wherever it was held, every player without a team counts as unsold | Game 1 was auctioned elsewhere and showed nobody as unsold | Only players who went unsold in the app |
| 58 | 2026-12-26 | One review per account, 1 to 5 stars with a comment, read only by the platform owner and deleted with the account | Honest feedback without a public score | Reviews everyone can read |
| 59 | 2026-12-26 | One auction: the marquee set first, then the main sets, planned on one page. Nothing moves on by itself; an admin starts Set 1, also with marquee players left, and can go back to them. The main sets can change until Set 1 starts. Replaces two separate rooms on screen; RTM still belongs to the marquee set | Owner's choice after testing: two auctions were hard to follow | Two rooms opened in any order |
| 60 | 2026-12-26 | Every game has all its sets from the start, and a player with a team is never in one. The database takes him out whenever squads change, and the hourly check looks for mistakes | Retained players must not come up for sale | Checking when a room opens |
| 61 | 2026-12-26 | The sets are one list in playing order that follows the auction until you scroll | Owner's choice: names say more than coloured blocks | One page per set |
| 62 | 2026-12-26 | On staging, Game 2 is a practice game: all eight test teams, CSK and SRH as admins, random retentions. Made once, and it does nothing where the test logins don't exist | Trying an auction shouldn't need invites | Inviting each test team |
| 63 | 2026-12-26 | The steps have one order: retentions, marquee set, main sets, finished, trades. Retentions and the marquee list lock when the first player is up; trades, replacements and power cards wait until the auction is finished; an admin can finish it with players left, and open it again | Owner's workflow; each step rests on the one before | Trusting admins to remember the order |
| 64 | 2026-12-26 | RTM is only offered to a team that somebody plays | Everyone waited 20 seconds for DC and MI | Letting an admin answer for them |
| 65 | 2026-12-26 | Pages carry a content security policy with a new nonce per visit, and HTTPS is enforced for two years | Text that gets into a page can never run as code | Headers without a policy |
| 66 | 2026-12-26 | Admin calls the app no longer uses are closed for everyone | A co-admin could change his own purse with them from outside the app | Leaving them open |
| 67 | 2026-12-26 | The stress test runs by hand on staging, with its own bots and games, and never on the live site | It measures the real free plan, and must not disturb a league | Testing on a local copy only |
| 68 | 2026-12-26 | Backups every night, made by the live site and locked with the owner's public key before they leave it. GitHub keeps them for 30 days. Only a code made in the owner's browser opens them. Private chats between two teams are left out | The free plan has no backups, and files kept with a public repository must be unreadable to others | The database password in a job without approval; a copy in the staging project |
| 69 | 2026-12-26 | Restoring runs from a release tag with approval, replaces everything at once or nothing, and leaves sign-ins to Google | A restore overwrites the league, so it is as guarded as a release | A restore button in the app |
| 70 | 2026-12-27 | A team can be put out by an admin at any time. When the first IPL match starts, every team under 18 players goes out by itself, once per game; an admin can bring it back as long as none of its players was taken | Owner's rule: teams tell us, or the date decides | Only showing the team as short |
| 71 | 2026-12-27 | Players of a team that is out become unsold at once: free for injury replacements, first request wins, and for the Mini Auction. They don't come into an auction that is still running | Owner's choice | Adding them to the main auction |
| 72 | 2026-12-27 | Money alone for a player is a trade, all season. The seller still needs 18 players afterwards | Owner's rule change, also helps a team that is one short | Money trades only before the Mini Auction |
| 73 | 2026-12-27 | No squad minimum in a trade. The 18 players are counted once, when the first IPL match starts; the trade form says when a team would be short | Owner's choice: a team with 14 needs four trades to get there | Refusing every trade that ends under 18 |
| 74 | 2026-12-27 | Players can't be released, not even before the Mini Auction | Owner's choice, agreed with his co-admin: simpler | A release window with refunds |
| 75 | 2026-12-27 | No Mini Auction in the app, and none in the standard rulebook. Players of teams that are out are only used as injury replacements | Owner's choice: it would confuse people once others use the app | A Mini Auction halfway through the season |
| 76 | 2026-12-27 | When players are swapped, the difference between their auction prices moves between the purses by itself (replaces 44). Either team can add extra money. For money alone only the agreed amount moves. A player's price never changes, also not when he is sold for another amount | Owner's rule, checked with his co-admin | Only the money two teams agree on; a new price after a sale |
| 77 | 2026-12-27 | Everyone sets their own team's retentions until the first player is up, at the fixed prices. Admins can still do it for a team, with another price if needed | Less that only an admin can do | Admins only |
| 78 | 2026-12-27 | The platform owner can delete a game by typing its name | Test games shouldn't stay | Hiding games |
| 79 | 2026-12-27 | RTM works in every part of the auction, also for players who come back unsold (replaces 15 and 32). Retained and RTM players share the limits: 6 in all, at most 5 capped and 2 uncapped | Owner's rule for games in the app | RTM for marquee players only |
| 80 | 2026-12-27 | The auction can be finished at any moment, also with a player up or paused: his bids are dropped and he goes unsold | Game 1 on staging was opened again and looked stuck | Only between two players |

## Staying on free plans

| Service | Free limit | Our expected use |
| --- | --- | --- |
| Supabase | 2 projects, 500 MB database, 200 concurrent realtime connections, 2 M realtime messages a month; pauses after 7 days idle | 2 projects, under 10 MB, 11 connections, a few thousand messages per auction; the hourly monitor prevents pausing |
| Vercel Hobby | Non-commercial use, generous bandwidth | A private game among friends |
| GitHub Actions | Unlimited minutes on public repos | CI on every PR, hourly monitor |
| Sentry Developer | 5,000 errors a month | A handful |

None of these accounts need a payment method, so nothing can be billed by surprise.

# Development and release process

## Environments

| Environment | Database | Web app | Updated by |
| --- | --- | --- | --- |
| Local | `supabase start` (Docker) or any Postgres for tests | `npm run dev` | you |
| CI | throwaway Postgres 17 + throwaway Supabase | none | every PR and push |
| Staging | Supabase project `ipl2027-staging` | Vercel preview, aliased to the staging domain | merge to `main` |
| Production | Supabase project `ipl2027-prod` | Vercel production | tag `v*`, after approval |

Staging and production are separate Supabase projects, so testing never
touches real squads or purses.

## Branches and pull requests

1. Branch from `main`: `feat/...`, `fix/...`, `chore/...`.
2. Commit in small steps, each with a message that says what changes.
3. Open a pull request. All four CI checks must pass.
4. Merge into `main` with a merge commit. `main` deploys to staging automatically.
5. Check staging. To release, tag: `git tag v0.2.0 && git push --tags`.
   The release stops unless CI passed on `main` for exactly that commit (`scripts/tests_passed.sh`); it waits if CI
   is still running. Then it waits for approval in the GitHub `production` environment.

`main` is protected by the ruleset `main` (Settings, Rules, Rulesets), since 29 December 2026: changes come through a pull
request, the checks `Unit tests and types`, `Database rules (integration tests)`, `Migrations on real Supabase` and
`App end-to-end (phone, full local Supabase)` must pass, and nobody can delete or overwrite the branch. No approval is
needed, because one person works on it: nobody can approve his own pull request. In an emergency the owner can set the
ruleset to Disabled for a moment.

## Database migrations

- One file per change in `supabase/migrations`, named with a timestamp.
- Never edit a migration that is already on `main`. Add a new one.
- Migrations run before the app deploys, so they must keep the currently
  deployed app working: add new columns and functions first; remove old ones
  in a later release.
- `npx supabase migration new <name>` creates a correctly named file.

## Reproducibility

- Node version pinned in `.nvmrc`; exact dependency versions in `package-lock.json` (`npm ci`).
- Supabase CLI and Vercel CLI versions pinned in the workflows.
- Player data is a migration generated from the CSV; CI checks they match.
- Random auction sets accept a seed, so a draw can be repeated.
- Dependabot opens weekly update PRs, which go through the same CI.

## Tests

| Layer | Where | Runs against | Command |
| --- | --- | --- | --- |
| Unit | `tests/unit` | plain TypeScript | `npm run test:unit` |
| Integration | `tests/db` | a fresh Postgres database per test, with every migration | `npm run test:db` |
| Compatibility | CI job | a real local Supabase (Docker) | CI only |
| UI / end-to-end | `tests/e2e` | a production build in a phone-sized Chrome, against a full local Supabase (auth, realtime) | `npm run build && npm run test:e2e` |
| Bad networks | `tests/e2e/support/network.ts` | the same, with added delay, low bandwidth or going offline | part of `test:e2e` |

Every bug fix comes with a test that fails before the fix.

## Monitoring

`.github/workflows/monitor.yml` is scheduled hourly against staging and production. GitHub
delays scheduled jobs, so in practice it runs every 3 to 7 hours:

- Calls `health_check()` and times it: slow database, clock skew, lots stuck past
  their timer, squads over 25 or 8 overseas, purses that don't match their ledger.
- Fetches the web app's home page, if `APP_URL` is set.
- On failure it opens one GitHub issue per environment (GitHub emails you), and
  closes it once the check passes again.
- The regular call keeps free Supabase projects from pausing for inactivity.

Run it by hand before and during an auction (Actions, Monitor, Run workflow).

## Rolling back

- Web app: in Vercel, open Deployments and promote the previous production
  deployment (instant), or revert the merge commit and tag a new release.
- Database: migrations only move forward. Write a new migration that undoes the
  change, release it the normal way. The free Supabase plan keeps no
  backups, so we make our own: see Backups below.
- Auction mistakes during play: use Undo in the host panel, not a rollback.

## Secrets

Set per environment (Settings, Environments, `staging` and `production`):

| Secret | Where to get it |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | Supabase account, Access tokens |
| `SUPABASE_PROJECT_REF` | project URL `https://<ref>.supabase.co` |
| `SUPABASE_DB_PASSWORD` | set when creating the project (kept for manual use) |
| `SUPABASE_DB_URL` | project, Connect, **Session pooler** string with the password filled in. Used by the deploy to apply migrations over IPv4 |
| `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | Vercel account and `vercel link` |

Variables (per environment): `SUPABASE_URL`, `SUPABASE_ANON_KEY` (public by design);
`STAGING_DOMAIN` (staging only), for example `ipl2027-staging.vercel.app`.

Repository variables for the monitor (Settings, Secrets and variables, Actions,
Variables tab), because it must not go through production's deploy protection:
`STAGING_SUPABASE_URL`, `STAGING_SUPABASE_ANON_KEY`, `STAGING_APP_URL`,
`PROD_APP_URL` (alone it is enough: the monitor then asks the site itself). Add it
after the first production release; until then the monitor skips production.

Never commit `.env` files. The Supabase anon key is safe in the browser;
the service-role key never leaves the server.

## First deploy of a new environment

1. Create the Supabase project (region near the players) and the Vercel project.
2. Add the secrets above.
3. Push to `main` (staging) or tag (production); the workflow applies migrations.
4. Run `scripts/bootstrap_admin.sql` once in that project's SQL editor.
5. Set up Google sign-in: a Web client in Google Cloud whose redirect address is the one shown on Supabase's
   Google provider page, its ID and secret on that same page, and the site's address under Authentication, URL Configuration.
6. Log in with that address, take a team, and send the game's invite link.

## Where the web app's public settings come from

`NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are injected by the
Deploy workflow from the GitHub environment's variables (`SUPABASE_URL`, `SUPABASE_ANON_KEY`), not read from
Vercel. Vercel gives values marked *Sensitive* to outside builds as the text `[SENSITIVE]`, which once shipped a
build that could not reach its database. `scripts/check_public_config.mjs` stops the deploy if any of the three is
missing or malformed.

## Staging test teams

Each staging deploy runs `scripts/test_teams.sh`: it creates or repairs the eight `<code>@ipl2027.test` logins, gives
them a new random password, and passes that password to the staging site for the "sign in as a test team" buttons.
Nobody needs to know or store it. The script refuses the production project, the step never runs for a production
release, and the production app has the buttons switched off.

## Match scores

`scores.yml` runs every four hours from March to June and can be started by hand (Actions > Scores > Run workflow).
Each run downloads Cricsheet's IPL file and stores every finished 2027 match again, so repeating it is harmless and
later corrections arrive by themselves. Entering another season, such as 2026, is a practice run that stores nothing.

- Staging gets them straight into its database. The live site gets them through its own `/api/scores`, with no secret
  to set up: GitHub signs a token saying which job is calling, the site accepts only `scores.yml` on `main`, and passes
  the scores on with a key that can do nothing else. Every deploy makes a new key; the database keeps fingerprints of
  the last five, so going back to an earlier deployment still works.
- After a release, run it once by hand with season 2026: the live job then reads the player list and stores nothing.
- GitHub switches off scheduled workflows in a public repo after 60 days without a commit. Check Actions in early March.
- A player Cricsheet knows but the app doesn't is listed in the run and under the match (admins only), to be linked there.

**Match night.** From March to June the same workflow runs every half hour from 6:40 PM to 2:40 AM in India, only for
[CricketData](https://cricketdata.org) scorecards (secret `CRICKETDATA_KEY`). They are stored as provisional points: right for
runs, wickets and fielding, without dot balls, and without the 4 points of someone who played but never batted, bowled or
caught. `_import_provisional` never touches a match that has Cricsheet's points or that an admin marked. When a card is empty or
doesn't add up, it is tried three times and then left to Cricsheet. Without the key nothing happens.

Checked in December 2026 on six IPL 2026 matches: five were right except for one catch given to another fielder, and one
had no scorecard at all.

**When something is missing.** Both jobs report how they went (`score_runs`), also when they fail. Manage, Season shows the last
success, what is late, and a log of every change of points. A match counts as final only when nobody is missing; otherwise the
leaderboard and the match say in red which team and player. The hourly monitor fails, and opens an issue, when a match has no
points after 12 hours or isn't final after 5 days.

Match data: [Cricsheet](https://cricsheet.org), Open Data Commons Attribution License.

## Stress test

Actions > Stress test > Run workflow, and choose what to test.

**auction**: ten bots sign in to staging, bid in the same instant, react to each other for a
minute, watch with up to 190 live connections, open the app together, and play one whole game with retentions, RTM and
trades. The result is on the run's summary page. It refuses the live project, removes its logins, and leaves one
"Finished bot game" to look at. Not more than a few times a month: it uses live messages from the free plan.

Result on 26 December 2026, from a GitHub machine in the US (a plain call to Mumbai takes 254 ms from there):

| | Typical | Slowest 5% | Worst |
| --- | --- | --- | --- |
| 10 bids in the same instant, answer to the bidder | 288 ms | 1047 ms | 4311 ms |
| New price on every phone | 251 ms | 413 ms | 1330 ms |
| New price with 190 people watching | 253 ms | 263 ms | |
| Auction page, 10 people opening it in the same second | 1434 ms | 1490 ms | 1490 ms |
| Auction page, 100 people in the same second | 6469 ms | 7442 ms | 7515 ms |

One winner in 25 of 25 rounds, no price missed on any phone, no errors, and a whole game of 212 lots added up.

**many**: several auctions at once, ten teams in each reacting to every price for 45 seconds. 27 December 2026, one run,
typical and slowest 5%:

| Auctions at once | Bids a second | Answer to a bid | Price on the phones | Errors |
| --- | --- | --- | --- | --- |
| 1 | 2.5 | 0.2 s, 0.9 s | 0.2 s, 0.3 s | 0 |
| 4 | 10.6 | 0.2 s, 0.8 s | 0.2 s, 0.3 s | 0 |
| 8 | 18.7 | 0.2 s, 0.4 s | 0.2 s, 0.3 s | 0 |
| 8, phones reading the whole screen after every bid, as before 27 December | 6.0 | 0.7 s, 5.5 s | 0.4 s, 1.5 s | 20 |

A bid now brings the new price itself, so a phone only reads the whole screen after a sale or a new player. No price was
missed. An earlier run the same day had time-outs from two auctions on, while the GitHub machine also couldn't reach
github.com. Private messages, trade offers and injury requests always arrived, within 1 to 2 seconds.

**game**: ten bots with different characters play a game on staging up to the trades, with two people leaving, RTM without
an answer, a wrong button and a private chat before every offer. "Game by bots" stays there to look at. About an hour.

**game-season**: the same, then a whole IPL season week by week with power cards, injuries and trades, on a database of its
own. Every purse is checked after a trade and every total after a week, against books kept outside the app. Season
`made-up` plays six games side by side in 8 minutes: run it after every change to the rules. Season `2026` takes the real scores
from Cricsheet, one download a day at most.

**phone**: the staging site in Chrome, slowed down to a cheap phone on 4G and an old one on 3G. First opening 2 to 4
seconds to see the price and 4 to 10 seconds until it is live, 265 KB; later prices appear in 0.3 s; memory stays at 5 MB
after 300 bids. Chrome doesn't slow the live connection itself, and this doesn't test a lost signal.

**season**: every IPL match at Cricsheet, scored by our code and by a separate Python version (`scripts/season`). 27,909
player scores in 1,243 matches, no difference. Then a season is played day by day in a bot league with trades, an injury
and power cards, and every team's total is compared after every day. CI does the same with a made-up season.

## Bot matches

The owner starts them on `/bots` (home page, staging only) and watches in the normal game page.

- **Setup, once:** a fine-grained GitHub token for this repository only, with *Actions: read and write* and nothing else, saved in Vercel as `BOTS_KEY` for *Preview*. It works after the next deploy to staging. When it expires the page says so.
- **How it runs:** the page makes the games (`bots_start`) and starts `.github/workflows/bots.yml` with the number of the run. `scripts/bots/play.ts` signs the bots in and plays. One run at a time, up to four games in it.
- **Checks:** `_bot_problems()` adds up every purse, squad, sale, card and point again without the app's own sums, after every player and every match. Forbidden things must be refused with the right answer. A real browser opens every page a few times during the auction.
- **Season:** `bots_process()` lets the bots play cards and trade, moves the game's dates so that match is just over, and stores the points through `_import_matches`, like the real thing.
- **Clean-up:** only by the owner, with Delete on the page. A whole auction uses roughly 11,000 live messages of the plan's 2 million a month.
- **Trying a change to the bots:** Actions, Stress test, `bots`, on a branch. It plays two games with a season on a database of its own.

## How fast scores arrive

Days between a match of IPL 2026 and the date in Cricsheet's file: same day 20, one day 27, two days 14, three to six days
13. In December 2026 about half of our downloads got a page that checks whether the visitor is a person ("Please wait while your
request is being verified") instead of the file. We don't try to get around that page. The next run may simply be served.

## Backups

`backup.yml` runs every night at about 3 in India. It proves to the live site which job it is, gets back everything
except private chats, already locked, and keeps the file for 30 days under the run. Turn it on once in the app:
Settings, Backups. The code shown there is the only way to open a backup, so it belongs in a password manager.
Until it is turned on the run is green but keeps no file, so check that the run has a file called `backup`.
Run it by hand before an auction (Actions > Backup > Run workflow), or use "Download a backup now" in the app.

After a disaster:

1. If the Supabase project itself is gone, create a new one and release once, so its tables exist.
2. Add the code as the secret `BACKUP_CODE` in the `production` environment.
3. Actions > Restore a backup > Run workflow. Choose the newest release tag, not `main`. Enter the number of the Backup
   run (the last part of its address) and the word RESTORE, and approve.
4. Remove the secret. People sign in with Google as always; their email gives them their team.

CI makes a backup in the browser and restores it into a real Supabase database on every change.

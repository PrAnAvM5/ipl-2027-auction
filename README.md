# IPL 2027 Auction

Web app for the IPL 2027 fantasy auction league: retentions, a live auction room
with RTM and chat, trade windows, and season scoring from real matches.

Stack: Next.js (web app, Vercel) + Supabase (Postgres, Auth, Realtime), hosted in Mumbai.
All game rules live in the database (`supabase/migrations`), so every screen
agrees and two bids can never race. See `docs/ARCHITECTURE.md` and `docs/DECISIONS.md`.

## Build status

| Phase | Scope | Status |
| --- | --- | --- |
| 1. Setup | participants, logins, purses | database done, UI next |
| 2. Retention + marquee | admin records results | database done, UI next |
| 3. Auction | sets, bids, timers, pause, RTM, undo, chat | database done, UI next |
| 4. Trade window | | not started |
| 5. Live season | Dream11 points, Power Surge, Kill Switch, leaderboard | not started |

## Run the tests

Needs Node 22 (`.nvmrc`) and any Postgres 16+ server.

```bash
npm ci
npm run test:unit
DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:db
npm run lint
```

End-to-end tests drive a production build in a phone-sized browser:

```bash
npm run build
npm run test:e2e            # PW_CHANNEL=chrome uses your installed Chrome
```

With `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` set (from `npx supabase status`)
and `E2E_EXPECT_DB=1`, they also check the app reaches the database. CI always runs them that way.

## Run a full local Supabase

Needs Docker.

```bash
npx supabase start          # Postgres, Auth, Realtime, local mail inbox
npx supabase db reset       # re-applies migrations + supabase/seed.sql
npm run dev                 # app on http://localhost:3000
```

## Money

All amounts are integer lakhs: 1 Cr = 100. A purse of 120 Cr is `12000`.

## Player data

`data/players_2027.csv` is the source. After editing it, run `npm run db:data`
and commit the regenerated migration. CI fails if the two disagree.

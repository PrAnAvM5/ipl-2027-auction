-- Core schema for the IPL 2027 Auction.
-- All money is stored as integer lakhs (1 Cr = 100 lakh) to avoid float rounding.

create table public.game_settings (
  id                        boolean primary key default true check (id),
  phase                     text not null default 'setup'
                              check (phase in ('setup', 'retention', 'auction', 'trade_window', 'season')),
  starting_purse_lakh       int  not null default 12000,
  min_squad                 int  not null default 18,
  max_squad                 int  not null default 25,
  max_overseas              int  not null default 8,
  base_capped_lakh          int  not null default 200,
  base_uncapped_lakh        int  not null default 30,
  increment_low_lakh        int  not null default 25,
  increment_high_lakh       int  not null default 50,
  increment_threshold_lakh  int  not null default 200,
  rtm_window_seconds        int  not null default 20,
  bid_resets_timer          boolean not null default true
);
insert into public.game_settings default values;

create table public.franchises (
  code text primary key,
  name text not null
);

create table public.participants (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid unique references auth.users (id) on delete set null,
  display_name   text not null,
  franchise_code text not null unique references public.franchises (code),
  is_admin       boolean not null default false,
  purse_lakh     int  not null default 12000 check (purse_lakh >= 0),
  rtm_cards      int  not null default 0 check (rtm_cards >= 0),
  created_at     timestamptz not null default now()
);

create table public.players (
  id             int generated always as identity primary key,
  name           text not null unique,
  ipl_team       text not null references public.franchises (code),
  role           text not null check (role in ('Batter', 'Bowler', 'All-rounder', 'Wicketkeeper')),
  nationality    text not null,
  is_overseas    boolean not null,
  is_capped     boolean not null,
  ipl_price_lakh int,
  is_marquee     boolean not null default false,
  image_url      text
);

create type public.acquisition as enum ('retained', 'marquee', 'auction', 'rtm', 'trade', 'replacement', 'admin');

-- Ownership is time-ranged so season points can be credited to whoever owned
-- the player on match day (trades, mini auction).
create table public.ownerships (
  id             bigint generated always as identity primary key,
  player_id      int  not null references public.players (id),
  participant_id uuid not null references public.participants (id),
  price_lakh     int  not null check (price_lakh >= 0),
  acquired_via   public.acquisition not null,
  event_id       bigint,
  valid_from     timestamptz not null default now(),
  valid_to       timestamptz,
  check (valid_to is null or valid_to >= valid_from)
);
create unique index ownerships_one_current_owner on public.ownerships (player_id) where valid_to is null;
create index ownerships_current_by_participant on public.ownerships (participant_id) where valid_to is null;

-- Every purse change is a ledger row; participants.purse_lakh is the running total.
create table public.purse_ledger (
  id             bigint generated always as identity primary key,
  participant_id uuid not null references public.participants (id),
  delta_lakh     int  not null,
  reason         text not null,
  player_id      int references public.players (id),
  event_id       bigint,
  actor          uuid,
  created_at     timestamptz not null default now()
);
create index purse_ledger_event on public.purse_ledger (event_id);

-- Auction --------------------------------------------------------------------

create table public.auction_sets (
  id         int generated always as identity primary key,
  ordinal    int  not null unique,
  name       text not null,
  created_at timestamptz not null default now()
);

create type public.lot_status as enum
  ('queued', 'live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide', 'sold', 'unsold');

create table public.lots (
  id                  int generated always as identity primary key,
  set_id              int  not null references public.auction_sets (id) on delete cascade,
  ordinal             int  not null,
  player_id           int  not null references public.players (id),
  base_lakh           int  not null,
  status              public.lot_status not null default 'queued',
  current_lakh        int,
  leader_id           uuid references public.participants (id),
  timer_seconds       int  not null default 30 check (timer_seconds in (10, 20, 30, 60)),
  deadline            timestamptz,
  paused_remaining_ms int,
  paused_from         public.lot_status,
  rtm_holder_id       uuid references public.participants (id),
  sold_to             uuid references public.participants (id),
  sold_lakh           int,
  sold_via            public.acquisition,
  version             int  not null default 0,
  updated_at          timestamptz not null default now(),
  unique (set_id, ordinal)
);
-- A player can be in at most one unfinished lot (unsold players may be re-lotted later).
create unique index lots_one_open_per_player on public.lots (player_id)
  where status not in ('sold', 'unsold');
-- At most one lot on the block at a time.
create unique index lots_one_on_block on public.lots ((true))
  where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide');

create table public.auction_state (
  id                    boolean primary key default true check (id),
  current_lot_id        int references public.lots (id) on delete set null,
  default_timer_seconds int not null default 30 check (default_timer_seconds in (10, 20, 30, 60))
);
insert into public.auction_state default values;

-- Append-only log. `before` is the lot row as it was, so any step can be undone.
create table public.auction_events (
  id         bigint generated always as identity primary key,
  lot_id     int references public.lots (id) on delete cascade,
  kind       text not null,
  actor      uuid,
  before     jsonb,
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default clock_timestamp(),
  undone_at  timestamptz,
  undone_by  uuid
);

create table public.bids (
  id             bigint generated always as identity primary key,
  lot_id         int  not null references public.lots (id) on delete cascade,
  participant_id uuid not null references public.participants (id),
  amount_lakh    int  not null check (amount_lakh > 0),
  event_id       bigint not null references public.auction_events (id),
  created_at     timestamptz not null default clock_timestamp(),
  undone_at      timestamptz
);
create index bids_by_lot on public.bids (lot_id, id desc);

create table public.chat_messages (
  id             bigint generated always as identity primary key,
  participant_id uuid not null references public.participants (id),
  body           text not null check (char_length(body) between 1 and 500),
  created_at     timestamptz not null default now()
);

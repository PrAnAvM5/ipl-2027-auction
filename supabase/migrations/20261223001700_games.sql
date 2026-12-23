-- Several separate games in one app.
--
-- Every table that belongs to a game has a game_id. The wall between games is enforced by the database:
-- the rules run as the role "game_rules", which row-level security limits to one game at a time, the one
-- _game() returns. A rule that forgets to filter by game still can't read or change another game.
-- Shared by all games: players, franchises, matches and match_points.

create table public.games (
  id          int generated always as identity primary key,
  name        text not null check (char_length(name) between 1 and 40),
  colour      text not null default 'yellow' check (colour in ('yellow', 'blue', 'violet', 'green', 'orange')),
  invite_code text unique,
  rulebook    text not null default '' check (char_length(rulebook) <= 20000),
  created_at  timestamptz not null default now()
);

-- Runs the platform: sees and manages every game, creates games, loads fixtures.
create table public.platform_owners (
  email   text primary key check (email = lower(email)),
  user_id uuid unique references auth.users (id) on delete set null
);

insert into public.games (name, colour) values ('Game 1', 'yellow'), ('Game 2', 'blue');

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'game_rules') then create role game_rules nologin; end if;
end $$;
grant game_rules to current_user;

create function public._uid() returns uuid language sql stable security definer set search_path = public as $$ select auth.uid() $$;
create function public._is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_owners where user_id = auth.uid())
$$;

-- The game this request is about: named by the app in the x-game header, and only honoured for someone who
-- is in that game (or owns the platform). Without a header, a person who is in exactly one game gets that one.
create function public._game() returns int
language plpgsql stable security definer set search_path = public as $$
declare
  me     uuid := auth.uid();
  wanted text := coalesce(nullif(current_setting('app.game_now', true), ''),
                          case when me is not null then nullif(current_setting('request.headers', true), '')::json ->> 'x-game' end,
                          nullif(current_setting('app.game', true), ''));
  g      int;
begin
  if wanted is not null and wanted !~ '^\d{1,9}$' then return null; end if;
  g := wanted::int;
  if me is null then return g; end if;  -- the database owner's own scripts; the API always has a user here
  if g is not null then
    if exists (select 1 from participants where user_id = me and game_id = g)
       or (_is_owner() and exists (select 1 from games where id = g)) then return g; end if;
    return null;
  end if;
  select min(game_id) into g from participants where user_id = me having count(*) = 1;
  return g;
end $$;

-- Everything that exists so far belongs to Game 1 --------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['game_settings', 'participants', 'ownerships', 'purse_ledger', 'auction_sets', 'lots', 'auction_state',
                           'auction_events', 'bids', 'chat_messages', 'bid_steps', 'point_corrections', 'power_cards', 'forecast'] loop
    execute format('alter table public.%I add column game_id int references public.games (id) on delete cascade', t);
    execute format('update public.%I set game_id = 1 where true', t);
    execute format('alter table public.%I alter column game_id set not null, alter column game_id set default public._game()', t);
  end loop;
end $$;

-- What was unique in the league is now unique in a game.
alter table public.game_settings drop constraint game_settings_pkey, drop column id, add primary key (game_id);
alter table public.auction_state drop constraint auction_state_pkey, drop column id, add primary key (game_id);
alter table public.forecast      drop constraint forecast_pkey, drop column id, add primary key (game_id);
alter table public.bid_steps     drop constraint bid_steps_pkey, add primary key (game_id, from_lakh);
alter table public.participants  drop constraint participants_user_id_key, drop constraint participants_franchise_code_key,
                                 drop constraint participants_email_key,
                                 add unique (game_id, user_id), add unique (game_id, franchise_code), add unique (game_id, email);
alter table public.point_corrections drop constraint point_corrections_pkey, add primary key (game_id, match_id, player_id),
                                     alter column actor drop not null;
drop index public.ownerships_one_current_owner, public.lots_one_open_per_player, public.lots_one_on_block,
           public.one_kill_per_player_and_match;
create unique index ownerships_one_current_owner on public.ownerships (game_id, player_id) where valid_to is null;
create unique index lots_one_open_per_player on public.lots (game_id, player_id) where status not in ('sold', 'unsold');
create unique index lots_one_on_block on public.lots (game_id) where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide');
create unique index one_kill_per_player_and_match on public.power_cards (game_id, match_id, target_player_id) where kind = 'kill';
create index participants_by_user on public.participants (user_id);
create index chat_by_game on public.chat_messages (game_id, id desc);
create index events_by_game on public.auction_events (game_id, id desc);

-- A row can only point at teams, sets and lots of its own game.
alter table public.participants add unique (game_id, id);
alter table public.auction_sets add unique (game_id, id);
alter table public.lots         add unique (game_id, id);
do $$
declare r record;
begin
  for r in select * from (values
    ('ownerships', 'participant_id', 'participants', ''), ('purse_ledger', 'participant_id', 'participants', ''),
    ('bids', 'participant_id', 'participants', ''), ('chat_messages', 'participant_id', 'participants', ''),
    ('power_cards', 'participant_id', 'participants', ''), ('point_corrections', 'actor', 'participants', ''),
    ('lots', 'leader_id', 'participants', ''), ('lots', 'rtm_holder_id', 'participants', ''), ('lots', 'sold_to', 'participants', ''),
    ('lots', 'set_id', 'auction_sets', 'on delete cascade'), ('bids', 'lot_id', 'lots', 'on delete cascade'),
    ('auction_events', 'lot_id', 'lots', 'on delete cascade')) as v (tab, col, target, extra) loop
    execute format('alter table public.%I drop constraint %I', r.tab, r.tab || '_' || r.col || '_fkey');
    execute format('alter table public.%I add constraint %I foreign key (game_id, %I) references public.%I (game_id, id) %s',
                   r.tab, r.tab || '_' || r.col || '_fkey', r.col, r.target, r.extra);
  end loop;
end $$;

-- Two auction rooms, one open at a time. RTM exists in the marquee room only.
alter table public.auction_sets drop constraint auction_sets_ordinal_key,
  add column room text not null default 'main' check (room in ('marquee', 'main')), add unique (game_id, room, ordinal);
alter table public.auction_state add column open_room text check (open_room in ('marquee', 'main'));

-- Which players are in a game's marquee set.
create table public.marquee_players (
  game_id   int not null default public._game() references public.games (id) on delete cascade,
  player_id int not null references public.players (id),
  primary key (game_id, player_id)
);
insert into public.marquee_players (game_id, player_id) select 1, id from public.players where is_marquee;

-- 'main' stays; 'auction' disappears after a few hours.
alter table public.chat_messages add column room text not null default 'main' check (room in ('main', 'auction'));

create table public.join_requests (
  id             int generated always as identity primary key,
  game_id        int  not null references public.games (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  email          text not null,
  display_name   text not null check (char_length(display_name) between 1 and 30),
  franchise_code text not null references public.franchises (code),
  status         text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at     timestamptz not null default now()
);
create unique index one_open_request on public.join_requests (game_id, user_id) where status = 'pending';

create function public._new_game_rows(p_game int) returns void language sql set search_path = public as $$
  insert into game_settings (game_id, phase) values (p_game, 'setup');
  insert into auction_state (game_id) values (p_game);
  insert into bid_steps (game_id, from_lakh, step_lakh) values (p_game, 0, 10), (p_game, 100, 25), (p_game, 400, 50);
$$;
select public._new_game_rows(2);

-- The wall --------------------------------------------------------------------------------------

grant usage on schema public to game_rules;
grant select, insert, update, delete on all tables in schema public to game_rules;
grant usage on all sequences in schema public to game_rules;
revoke all on public.platform_owners from game_rules;

do $$
declare t text;
begin
  foreach t in array array['game_settings', 'participants', 'ownerships', 'purse_ledger', 'auction_sets', 'lots', 'auction_state',
                           'auction_events', 'bids', 'chat_messages', 'bid_steps', 'point_corrections', 'power_cards', 'forecast',
                           'marquee_players', 'join_requests'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "one game at a time" on public.%I to game_rules
                    using (game_id = (select public._game())) with check (game_id = (select public._game()))', t);
  end loop;
  alter table public.games enable row level security;
  alter table public.platform_owners enable row level security;
  create policy "one game at a time" on public.games to game_rules
    using (id = (select public._game())) with check (id = (select public._game()));
  foreach t in array array['players', 'franchises', 'matches', 'match_points'] loop
    execute format('create policy "shared by all games" on public.%I to game_rules using (true) with check (true)', t);
  end loop;
  -- The same for what the app reads directly.
  foreach t in array array['game_settings', 'participants', 'ownerships', 'purse_ledger', 'auction_sets', 'lots', 'auction_state',
                           'auction_events', 'bids', 'chat_messages', 'bid_steps'] loop
    execute format('drop policy "members read" on public.%I', t);
    execute format('create policy "members read" on public.%I for select to authenticated using (game_id = (select public._game()))', t);
  end loop;
end $$;
revoke all on public.games, public.platform_owners, public.marquee_players, public.join_requests from anon, authenticated;
grant select on public.marquee_players to authenticated;
create policy "members read" on public.marquee_players for select to authenticated using (game_id = (select public._game()));

create or replace function public.is_participant() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from participants where user_id = auth.uid()) or _is_owner()
$$;

-- Views follow the reader's own limits instead of the view owner's.
drop view public._scored, public.auction_pool, public.squad_summary;
alter view public.current_squads set (security_invoker = true);
create view public.squad_summary with (security_invoker = true) as
select p.game_id, p.id as participant_id, p.display_name, p.franchise_code, p.purse_lakh, p.rtm_cards,
       count(o.id)::int as squad_count, (count(o.id) filter (where pl.is_overseas))::int as overseas_count,
       (s.max_squad - count(o.id))::int as slots_left,
       (s.max_overseas - count(o.id) filter (where pl.is_overseas))::int as overseas_left,
       greatest(0, p.purse_lakh) as max_bid_lakh
from participants p
join game_settings s on s.game_id = p.game_id
left join ownerships o on o.participant_id = p.id and o.valid_to is null
left join players pl on pl.id = o.player_id
group by p.id, s.max_squad, s.max_overseas;
create view public.auction_pool with (security_invoker = true) as
select g.game_id, pl.*
from game_settings g cross join players pl
where not exists (select 1 from marquee_players m where m.game_id = g.game_id and m.player_id = pl.id)
  and not exists (select 1 from ownerships o where o.game_id = g.game_id and o.player_id = pl.id and o.valid_to is null);
create view public._scored with (security_invoker = true) as
select g.game_id, m.id as match_id, m.starts_at, x.player_id, o.participant_id, x.calculated,
       coalesce(c.points, x.calculated) as base, x.breakdown, c.points is not null as corrected,
       k.id is not null as killed, s.id is not null as surged,
       case when k.id is not null then 0                                       -- Kill Switch beats Power Surge
            when s.id is not null then 2 * coalesce(c.points, x.calculated)    -- negatives double too
            else coalesce(c.points, x.calculated) end as points
from game_settings g
join matches m on m.status = 'done'
join lateral (
  select mp.player_id, mp.points as calculated, mp.breakdown from match_points mp where mp.match_id = m.id
  union all
  select pc.player_id, null, null from point_corrections pc
  where pc.game_id = g.game_id and pc.match_id = m.id
    and not exists (select 1 from match_points mp where mp.match_id = m.id and mp.player_id = pc.player_id)) x on true
left join point_corrections c on c.game_id = g.game_id and c.match_id = m.id and c.player_id = x.player_id
left join ownerships o on o.game_id = g.game_id and o.player_id = x.player_id
  and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at)
left join power_cards k on k.game_id = g.game_id and k.match_id = m.id and k.kind = 'kill' and k.target_player_id = x.player_id
left join power_cards s on s.match_id = m.id and s.kind = 'surge' and s.participant_id = o.participant_id;
revoke all on public._scored, public.squad_summary, public.auction_pool from anon, authenticated;
grant select on public.squad_summary, public.auction_pool to authenticated;
grant select (game_id) on public.participants to authenticated;
grant select on public._scored, public.squad_summary, public.auction_pool, public.current_squads to game_rules;

-- Who is asking --------------------------------------------------------------------------------

-- The caller in this game. The platform owner counts as an admin everywhere, also where he has no team;
-- then id is null.
create or replace function public._me() returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare p participants;
begin
  select * into p from participants where user_id = _uid();
  if _is_owner() and _game() is not null then
    p.is_admin := true;
    p.game_id := _game();
  elsif p.id is null then
    raise exception 'not_a_participant';
  end if;
  return p;
end $$;

-- The caller's team, for anything only a team can do.
create function public._player() returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare p participants := _me();
begin
  if p.id is null then raise exception 'no_team'; end if;
  return p;
end $$;

create function public._require_owner() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not _is_owner() then raise exception 'owner_only'; end if;
end $$;

create or replace function public._settings() returns public.game_settings
language sql stable security definer set search_path = public as $$ select * from game_settings $$;

create function public._room_of(l public.lots) returns text
language sql stable set search_path = public as $$ select room from auction_sets where id = l.set_id $$;
create function public._via(l public.lots) returns public.acquisition
language sql stable set search_path = public as $$ select (case _room_of(l) when 'marquee' then 'marquee' else 'auction' end)::acquisition $$;


-- The auction rules, now per game ------------------------------------------------------------------


create or replace function public._log(l lots, p_kind text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS bigint
 LANGUAGE sql
 SET search_path = public
AS $$
  insert into auction_events (lot_id, kind, actor, before, payload)
  values (l.id, p_kind, _uid(), to_jsonb(l), p_payload)
  returning id
$$;

create or replace function public._apply_purse(p_participant uuid, p_delta integer, p_reason text, p_player integer DEFAULT NULL::integer, p_event bigint DEFAULT NULL::bigint)
 RETURNS void
 LANGUAGE sql
 SET search_path = public
AS $$
  update participants set purse_lakh = purse_lakh + p_delta where id = p_participant;
  insert into purse_ledger (participant_id, delta_lakh, reason, player_id, event_id, actor)
  values (p_participant, p_delta, p_reason, p_player, p_event, _uid());
$$;

create or replace function public._close_bidding(l lots, p_kind text)
 RETURNS lots
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  s      game_settings := _settings();
  holder uuid;
  ev     bigint;
  r      lots;
begin
  if l.leader_id is null then
    perform _log(l, p_kind || '_unsold');
    update lots set status = 'unsold', deadline = null, version = version + 1, updated_at = now()
    where id = l.id returning * into r;
    return r;
  end if;

  select p.id into holder
  from participants p join players pl on pl.ipl_team = p.franchise_code
  where pl.id = l.player_id and _room_of(l) = 'marquee' and p.rtm_cards > 0 and p.id <> l.leader_id
    and _eligibility(p.id, l.player_id, l.current_lakh) is null;

  if holder is not null then
    perform _log(l, 'rtm_offered', jsonb_build_object('holder', holder));
    update lots set status = 'rtm_offer', rtm_holder_id = holder,
                    deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                    version = version + 1, updated_at = now()
    where id = l.id returning * into r;
    return r;
  end if;

  ev := _log(l, p_kind || '_sold');
  return _finalize(l, l.leader_id, l.current_lakh, _via(l), ev);
end $$;

create or replace function public._to_decide(l lots)
 RETURNS lots
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  s  game_settings := _settings();
  ev bigint;
  r  lots;
begin
  if _eligibility(l.rtm_holder_id, l.player_id, l.current_lakh) is not null then
    ev := _log(l, 'rtm_unaffordable');
    return _finalize(l, l.leader_id, l.current_lakh, _via(l), ev);
  end if;
  update lots set status = 'rtm_decide', current_lakh = l.current_lakh,
                  deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into r;
  return r;
end $$;

create or replace function public.rtm_decide(p_match boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me     participants := _player();
  l      lots := _on_block();
  reason text;
  ev     bigint;
begin
  if l.status <> 'rtm_decide' then raise exception 'not_decide_stage'; end if;
  if l.rtm_holder_id <> me.id then raise exception 'not_rtm_holder'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if p_match then
    reason := _eligibility(me.id, l.player_id, l.current_lakh);
    if reason is not null then raise exception '%', reason; end if;
    ev := _log(l, 'rtm_matched');
    return _lot_json(_finalize(l, me.id, l.current_lakh, 'rtm', ev));
  end if;
  ev := _log(l, 'rtm_passed');
  return _lot_json(_finalize(l, l.leader_id, l.current_lakh, _via(l), ev));
end $$;

create or replace function public.rtm_raise(p_amount_lakh integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me     participants := _player();
  l      lots := _on_block();
  reason text;
begin
  if l.status <> 'rtm_raise' then raise exception 'not_raise_stage'; end if;
  if l.leader_id <> me.id then raise exception 'not_buyer'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if p_amount_lakh is null or p_amount_lakh <= l.current_lakh then
    perform _log(l, 'raise_skipped');
  else
    reason := _eligibility(me.id, l.player_id, p_amount_lakh);
    if reason is not null then raise exception '%', reason; end if;
    perform _log(l, 'raised', jsonb_build_object('amount', p_amount_lakh));
    l.current_lakh := p_amount_lakh;
  end if;
  return _lot_json(_to_decide(l));
end $$;

create or replace function public.rtm_respond(p_use boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me participants := _player();
  s  game_settings := _settings();
  l  lots := _on_block();
  ev bigint;
begin
  if l.status <> 'rtm_offer' then raise exception 'no_rtm_offer'; end if;
  if l.rtm_holder_id <> me.id then raise exception 'not_rtm_holder'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if not p_use then
    ev := _log(l, 'rtm_declined');
    return _lot_json(_finalize(l, l.leader_id, l.current_lakh, _via(l), ev));
  end if;
  perform _log(l, 'rtm_claimed');
  update lots set status = 'rtm_raise',
                  deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

create or replace function public.place_bid(p_lot_id integer, p_amount_lakh integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me     participants := _player();
  s      game_settings := _settings();
  l      lots;
  reason text;
  ev     bigint;
begin
  select * into l from lots where id = p_lot_id for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status <> 'live' then raise exception 'lot_not_open'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if l.leader_id = me.id then raise exception 'already_leading'; end if;
  if p_amount_lakh < _min_next_bid(l) then
    raise exception 'bid_too_low' using detail = _min_next_bid(l)::text;
  end if;
  reason := _eligibility(me.id, l.player_id, p_amount_lakh);
  if reason is not null then raise exception '%', reason; end if;

  ev := _log(l, 'bid', jsonb_build_object('participant', me.id, 'amount', p_amount_lakh));
  insert into bids (lot_id, participant_id, amount_lakh, event_id)
  values (l.id, me.id, p_amount_lakh, ev);
  update lots set current_lakh = p_amount_lakh, leader_id = me.id,
                  deadline = case when s.bid_resets_timer
                                  then clock_timestamp() + make_interval(secs => timer_seconds)
                                  else deadline end,
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

create or replace function public.admin_undo_last(p_event_id bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  e     auction_events;
  r     record;
  old   lots;
  l     lots;
begin
  select * into e from auction_events where undone_at is null order by id desc limit 1 for update;
  if not found then raise exception 'nothing_to_undo'; end if;
  if p_event_id is not null and e.id <> p_event_id then raise exception 'already_changed'; end if;

  delete from ownerships where event_id = e.id;
  for r in select * from purse_ledger where event_id = e.id loop
    update participants set purse_lakh = purse_lakh - r.delta_lakh where id = r.participant_id;
  end loop;
  delete from purse_ledger where event_id = e.id;
  update bids set undone_at = clock_timestamp() where event_id = e.id;
  if e.kind = 'rtm_matched' then
    update participants set rtm_cards = rtm_cards + 1 where id = (e.before ->> 'rtm_holder_id')::uuid;
  end if;
  if e.kind = 'start' then
    update auction_state set current_lot_id = (e.payload ->> 'prev_current_lot')::int where true;
  end if;

  old := jsonb_populate_record(null::lots, e.before);
  if old.status in ('live', 'rtm_offer', 'rtm_raise', 'rtm_decide') then
    old.paused_from := old.status;
    old.paused_remaining_ms := case when old.status = 'live' then old.timer_seconds
                                    else s.rtm_window_seconds end * 1000;
    old.status := 'paused';
    old.deadline := null;
  end if;
  update lots set status = old.status, current_lakh = old.current_lakh, leader_id = old.leader_id,
                  timer_seconds = old.timer_seconds, deadline = old.deadline,
                  paused_remaining_ms = old.paused_remaining_ms, paused_from = old.paused_from,
                  rtm_holder_id = old.rtm_holder_id, sold_to = old.sold_to, sold_lakh = old.sold_lakh,
                  sold_via = old.sold_via, version = version + 1, updated_at = now()
  where id = e.lot_id returning * into l;

  update auction_events set undone_at = clock_timestamp(), undone_by = _uid() where id = e.id;
  return _lot_json(l) || jsonb_build_object('undone_event', e.kind);
end $$;

create or replace function public.admin_set_phase(p_phase text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare admin participants := _require_admin();
begin
  update game_settings set phase = p_phase where true;
end $$;

create or replace function public.admin_load_results(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  r     record;
  bad   text;
  season_start constant timestamptz := '2026-12-01 00:00+05:30';
begin
  -- Loading again corrects mistakes, but must never wipe a season that is under way.
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;

  create temporary table result_rows on commit drop as
  select (x ->> 'player_id')::int as player_id, x ->> 'team' as team, (x ->> 'price_lakh')::int as price_lakh,
         coalesce(nullif(x ->> 'via', ''), 'auction')::acquisition as via, p.id as participant_id, pl.is_overseas
  from jsonb_array_elements(p_rows) x
  left join participants p on p.franchise_code = x ->> 'team'
  left join players pl on pl.id = (x ->> 'player_id')::int;

  if not exists (select 1 from result_rows) then raise exception 'no_rows'; end if;
  if exists (select 1 from result_rows where participant_id is null or is_overseas is null
             or price_lakh is null or price_lakh < 0 or via not in ('retained', 'marquee', 'auction', 'rtm')) then
    raise exception 'invalid_row';
  end if;
  if exists (select 1 from result_rows group by player_id having count(*) > 1) then raise exception 'player_twice'; end if;
  select team into bad from result_rows group by team having sum(price_lakh) > s.starting_purse_lakh limit 1;
  if found then raise exception 'over_purse' using detail = bad; end if;
  select team into bad from result_rows group by team
  having count(*) > s.max_squad or count(*) filter (where is_overseas) > s.max_overseas limit 1;
  if found then raise exception 'squad_limits' using detail = bad; end if;

  -- Clears any practice auction along with an earlier version of the result.
  delete from auction_sets where true;
  delete from ownerships where true;
  delete from purse_ledger where true;
  update participants set purse_lakh = s.starting_purse_lakh, rtm_cards = 0 where true;

  for r in select * from result_rows loop
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (r.player_id, r.participant_id, r.price_lakh, r.via, season_start);
    perform _apply_purse(r.participant_id, -r.price_lakh, 'main auction result', r.player_id);
  end loop;
  update game_settings set phase = 'season' where true;
  update auction_state set open_room = null, current_lot_id = null where true;
  drop table result_rows;
  return jsonb_array_length(p_rows);
end $$;

create or replace function public.admin_correct_points(p_match_id integer, p_player_id integer, p_points integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare admin participants := _require_admin();
begin
  if not exists (select 1 from matches where id = p_match_id and status = 'done') then raise exception 'match_not_done'; end if;
  if p_points is null then
    delete from point_corrections where match_id = p_match_id and player_id = p_player_id;
  else
    insert into point_corrections (match_id, player_id, points, actor) values (p_match_id, p_player_id, p_points, admin.id)
    on conflict (game_id, match_id, player_id) do update set points = excluded.points, actor = excluded.actor, created_at = now();
  end if;
end $$;

create or replace function public.declare_power(p_match_id integer, p_kind text, p_target integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me participants := _player();
  m  matches;
  t  players;
  owner uuid;
begin
  if p_kind is null or p_kind not in ('surge', 'kill') then raise exception 'invalid_card'; end if;
  if (_settings()).phase not in ('season', 'trade_window') then raise exception 'season_not_started'; end if;
  -- One declaration at a time per match, so "first valid one wins" is exact, and per team, so nobody overspends.
  select * into m from matches where id = p_match_id for update;
  if not found then raise exception 'no_such_match'; end if;
  perform 1 from participants where id = me.id for update;
  if _power_locked(m) then raise exception 'too_late'; end if;
  if _cards_left(me.id, p_kind) <= 0 then raise exception 'none_left'; end if;

  if p_kind = 'surge' then
    if exists (select 1 from power_cards where participant_id = me.id and match_id = m.id and kind = 'surge') then
      raise exception 'already_declared';
    end if;
    p_target := null;
  else
    select * into t from players where id = p_target;
    if not found or t.ipl_team not in (m.home, m.away) then raise exception 'not_in_this_match'; end if;
    select participant_id into owner from ownerships where player_id = t.id and valid_to is null;
    if owner is null then raise exception 'nobody_owns_him'; end if;
    if owner = me.id then raise exception 'own_player'; end if;
    if exists (select 1 from power_cards where match_id = m.id and kind = 'kill' and target_player_id = t.id) then
      raise exception 'already_targeted';
    end if;
  end if;

  insert into power_cards (participant_id, match_id, kind, target_player_id) values (me.id, m.id, p_kind, p_target);
  -- The rulebook wants declarations made in front of the group.
  insert into chat_messages (participant_id, body) values (me.id,
    case p_kind when 'surge' then 'Power Surge for ' || m.home || ' v ' || m.away
                else 'Kill Switch on ' || t.name || ' for ' || m.home || ' v ' || m.away end);
end $$;

create or replace function public.host_set_timer(p_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  l     lots;
begin
  if p_seconds not in (10, 20, 30, 60) then raise exception 'invalid_timer'; end if;
  update auction_state set default_timer_seconds = p_seconds where true;
  select * into l from lots
  where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') for update;
  if not found then
    return jsonb_build_object('default_timer_seconds', p_seconds);
  end if;
  update lots set timer_seconds = p_seconds,
                  deadline = case when status = 'live'
                                  then clock_timestamp() + make_interval(secs => p_seconds) else deadline end,
                  paused_remaining_ms = case when status = 'paused' and paused_from = 'live'
                                             then p_seconds * 1000 else paused_remaining_ms end,
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

create or replace function public.host_start_lot(p_lot_id integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  st    auction_state;
  l     lots;
begin
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  select * into st from auction_state for update;
  if st.open_room is null then raise exception 'room_closed'; end if;
  if p_lot_id is null then
    select lt.* into l from lots lt join auction_sets s on s.id = lt.set_id
    where lt.status = 'queued' and s.room = st.open_room order by s.ordinal, lt.ordinal limit 1 for update of lt;
    if not found then raise exception 'no_queued_lots'; end if;
  else
    select * into l from lots where id = p_lot_id for update;
    if not found or l.status <> 'queued' then raise exception 'lot_not_queued'; end if;
    if _room_of(l) <> st.open_room then raise exception 'other_room'; end if;
  end if;
  perform _log(l, 'start', jsonb_build_object('prev_current_lot', st.current_lot_id));
  update lots set status = 'live', current_lakh = null, leader_id = null, rtm_holder_id = null,
                  timer_seconds = st.default_timer_seconds,
                  deadline = clock_timestamp() + make_interval(secs => st.default_timer_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  update auction_state set current_lot_id = l.id where true;
  return _lot_json(l);
end $$;

create or replace function public.player_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me participants := _me();
  s  game_settings := _settings();
begin
  return (
    select jsonb_agg(jsonb_build_object(
      'id', pl.id, 'name', pl.name, 'role', pl.role, 'ipl_team', pl.ipl_team,
      'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
      'base_lakh', case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end,
      'status', case when o.id is not null then 'sold'
                     when l.status in ('live', 'paused') then 'live'
                     when l.status = 'unsold' then 'unsold'
                     when mp.player_id is not null and l.id is null then 'marquee'
                     else 'upcoming' end,
      'set', case when l.status = 'queued' then st.name end,
      'owner_id', o.participant_id, 'price_lakh', o.price_lakh, 'via', o.acquired_via) order by pl.name)
    from players pl
    left join ownerships o on o.player_id = pl.id and o.valid_to is null
    left join lateral (select * from lots x where x.player_id = pl.id order by x.id desc limit 1) l on true
    left join auction_sets st on st.id = l.set_id
    left join marquee_players mp on mp.player_id = pl.id
  );
end $$;

create or replace function public.match_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'match_no', m.match_no, 'stage', m.stage, 'home', m.home, 'away', m.away,
      'starts_at', m.starts_at, 'venue', m.venue, 'status', m.status, 'locked', _power_locked(m),
      'unlinked', case when _is_owner() then m.unlinked else '[]' end,
      'cards', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', c.participant_id, 'kind', c.kind, 'target', pl.name)
                                          order by c.id), '[]')
                from power_cards c left join players pl on pl.id = c.target_player_id where c.match_id = m.id),
      'totals', (select coalesce(jsonb_object_agg(x.participant_id, x.points), '{}')
                 from (select participant_id, sum(points) points from _scored
                       where match_id = m.id and participant_id is not null group by participant_id) x))
      order by m.starts_at, m.id), '[]')
    from matches m);
end $$;

create or replace function public.leaderboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me   participants := _me();
  last date := (select max((starts_at at time zone 'Asia/Kolkata')::date) from matches where status = 'done');
begin
  return jsonb_build_object(
    'matches_done', (select count(*) from matches where status = 'done'),
    'last_day', last,
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'participant_id', p.id, 'points', coalesce(t.points, 0), 'last_day_points', coalesce(t.last_points, 0),
        'surges_left', _cards_left(p.id, 'surge'), 'kills_left', _cards_left(p.id, 'kill'))
        order by coalesce(t.points, 0) desc, p.franchise_code), '[]')
      from participants p
      left join (select participant_id, sum(points) as points,
                        sum(points) filter (where (starts_at at time zone 'Asia/Kolkata')::date = last) as last_points
                 from _scored group by participant_id) t on t.participant_id = p.id));
end $$;

create or replace function public.admin_adjust_purse(p_participant uuid, p_delta_lakh integer, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  purse int;
begin
  perform _apply_purse(p_participant, p_delta_lakh, 'admin: ' || p_reason);
  select purse_lakh into purse from participants where id = p_participant;
  return purse;
end $$;


create or replace function public.admin_load_forecast(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me participants := _me();
begin
  perform _require_owner();
  if jsonb_typeof(p -> 'teams') is distinct from 'array' or jsonb_typeof(p -> 'players') is distinct from 'array' then
    raise exception 'invalid_forecast';
  end if;
  insert into forecast (game_id, teams, players) values (me.game_id, p -> 'teams', p -> 'players')
  on conflict (game_id) do update set teams = excluded.teams, players = excluded.players, loaded_at = now();
end $$;

-- Everyone in the game sees the team forecast; only the platform owner gets the players.
create or replace function public.forecast_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select jsonb_build_object('teams', f.teams, 'players', case when _is_owner() then f.players end) from forecast f);
end $$;
alter table public.game_settings drop column main_admin_code;

drop function public.admin_build_sets(int, text);
create function public.admin_build_sets(p_set_size int, p_seed text default null, p_room text default 'main') returns int
language plpgsql security definer set search_path = public as $$
declare
  admin  participants := _require_admin();
  s      game_settings := _settings();
  total  int;
  i      int := 0;
  set_id int;
  r      record;
begin
  if p_set_size < 1 then raise exception 'invalid_set_size'; end if;
  if p_room is null or p_room not in ('marquee', 'main') then raise exception 'invalid_room'; end if;
  if exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = p_room and l.status <> 'queued') then
    raise exception 'auction_already_started';
  end if;
  delete from auction_sets where room = p_room;
  for r in
    select c.id, c.is_capped, count(*) over () as n,
           row_number() over (order by case when p_seed is null then random()::text else md5(p_seed || c.id::text) end) - 1 as rn
    from (select id, is_capped from auction_pool where p_room = 'main'
          union all
          select pl.id, pl.is_capped from marquee_players m join players pl on pl.id = m.player_id
          where p_room = 'marquee' and not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null)) c
    order by rn
  loop
    if r.rn % p_set_size = 0 then
      i := i + 1;
      insert into auction_sets (ordinal, name, room)
      values (i, case when p_room = 'main' then 'Set ' || i when r.n <= p_set_size then 'Marquee set' else 'Marquee set ' || i end, p_room)
      returning id into set_id;
    end if;
    insert into lots (set_id, ordinal, player_id, base_lakh)
    values (set_id, (r.rn % p_set_size) + 1, r.id, case when r.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end);
    total := r.n;
  end loop;
  return coalesce(total, 0);
end $$;

-- Unsold players come back in the room that is open now.
create or replace function public.admin_add_unsold_set(p_name text default 'Accelerated round') returns int
language plpgsql security definer set search_path = public as $$
declare
  admin  participants := _require_admin();
  s      game_settings := _settings();
  r      text := coalesce((select open_room from auction_state), 'main');
  set_id int;
  n      int;
begin
  insert into auction_sets (ordinal, name, room)
  values ((select coalesce(max(ordinal), 0) + 1 from auction_sets where room = r), p_name, r) returning id into set_id;
  insert into lots (set_id, ordinal, player_id, base_lakh)
  select set_id, row_number() over (order by random()), pl.id,
         case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end
  from players pl
  where exists (select 1 from lots l join auction_sets x on x.id = l.set_id
                where l.player_id = pl.id and l.status = 'unsold' and (r = 'main' or x.room = 'marquee'))
    and not exists (select 1 from lots l where l.player_id = pl.id and l.status not in ('sold', 'unsold'))
    and not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null);
  get diagnostics n = row_count;
  if n = 0 then delete from auction_sets where id = set_id; end if;
  return n;
end $$;

-- Opens a room, or closes the auction when p_room is null.
create function public.admin_open_room(p_room text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if p_room is not null and p_room not in ('marquee', 'main') then raise exception 'invalid_room'; end if;
  perform 1 from auction_state for update;
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  if p_room is not null and not exists (select 1 from auction_sets where room = p_room) then raise exception 'no_sets'; end if;
  update auction_state set open_room = p_room, current_lot_id = null where true;
  if p_room is not null then
    update game_settings set phase = 'auction' where phase in ('setup', 'retention');
  end if;
end $$;

-- Ends the auctions and starts the season for this game.
create function public.admin_start_season() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform admin_open_room(null);
  if not exists (select 1 from ownerships) then raise exception 'no_squads'; end if;
  update game_settings set phase = 'season' where true;
end $$;

create function public.admin_set_marquee(p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from auction_sets where room = 'marquee') then raise exception 'sets_exist'; end if;
  delete from marquee_players where true;
  insert into marquee_players (player_id) select distinct unnest(p_players);
  return (select count(*) from marquee_players);
end $$;

-- Chat -----------------------------------------------------------------------------------------

create function public._auction_chat_since() returns timestamptz language sql stable as $$ select now() - interval '6 hours' $$;

drop function public.send_chat(text);
create function public.send_chat(p_body text, p_room text default 'main') returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  mid bigint;
begin
  delete from chat_messages where room = 'auction' and created_at < _auction_chat_since();
  insert into chat_messages (participant_id, body, room) values (me.id, btrim(p_body), p_room) returning id into mid;
  return mid;
end $$;

-- The main chat is only messages. The auction chat also shows sales, and forgets everything after 6 hours.
drop function public.chat_feed(int);
create function public.chat_feed(p_room text default 'main', p_limit int default 80) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(f.item order by f.at, f.item ->> 'key'), '[]')
    from (
      select x.at, x.item from (
        select m.created_at as at,
               jsonb_build_object('key', 'm' || m.id, 'id', m.id, 'participant_id', m.participant_id, 'body', m.body) as item
        from (select * from chat_messages where room = p_room and (room = 'main' or created_at >= _auction_chat_since())
              order by id desc limit least(p_limit, 200)) m
        union all
        select e.created_at,
               jsonb_build_object('key', 's' || e.id, 'player', pl.name, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh)
        from (select distinct on (lot_id) * from auction_events
              where p_room = 'auction' and undone_at is null and (kind like '%\_sold' or kind like '%\_unsold' or kind like 'rtm\_%' or kind = 'match_lapsed')
              order by lot_id, id desc) e
        join lots l on l.id = e.lot_id and l.status in ('sold', 'unsold')
        join players pl on pl.id = l.player_id
        where e.created_at >= _auction_chat_since()
      ) x order by x.at desc limit least(p_limit, 200)
    ) f);
end $$;

-- Reading a game -------------------------------------------------------------------------------


create or replace function public.room_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me  participants := _me();
  cur int := (select current_lot_id from auction_state);
  open text := (select open_room from auction_state);
begin
  return jsonb_build_object(
    'server_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', (select phase from game_settings),
    'open_room', open,
    -- How far each room is, so the app knows which ones exist.
    'rooms', (select coalesce(jsonb_object_agg(r.room, r.j), '{}') from (
                select s.room, jsonb_build_object('total', count(*), 'left', count(*) filter (where l.status = 'queued')) j
                from auction_sets s join lots l on l.set_id = s.id group by s.room) r),
    'limits', (select jsonb_build_object('min_squad', min_squad, 'max_squad', max_squad, 'max_overseas', max_overseas)
               from game_settings),
    'lot', (select to_jsonb(l) from lots l where l.id = cur),
    'player', (select jsonb_build_object('id', pl.id, 'name', pl.name, 'role', pl.role, 'nationality', pl.nationality,
                                         'ipl_team', pl.ipl_team, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped)
               from lots l join players pl on pl.id = l.player_id where l.id = cur),
    'set', (select jsonb_build_object('name', s.name, 'ordinal', s.ordinal,
                                      'room', s.room, 'count', (select count(*) from auction_sets x where x.room = s.room),
                                      'size', (select count(*) from lots x where x.set_id = s.id))
            from lots l join auction_sets s on s.id = l.set_id where l.id = cur),
    'bids', (select coalesce(jsonb_agg(b order by b.id desc), '[]')
             from (select id, participant_id, amount_lakh from bids
                   where lot_id = cur and undone_at is null order by id desc limit 4) b),
    'next', (select coalesce(jsonb_agg(n.j order by n.so, n.lo), '[]')
             from (select s.ordinal so, l.ordinal lo,
                          jsonb_build_object('lot_id', l.id, 'name', pl.name, 'role', pl.role,
                                             'is_overseas', pl.is_overseas, 'base_lakh', l.base_lakh) j
                   from lots l join auction_sets s on s.id = l.set_id join players pl on pl.id = l.player_id
                   where l.status = 'queued' and s.room = open order by s.ordinal, l.ordinal limit 2) n),
    'steps', (select jsonb_agg(jsonb_build_object('from_lakh', from_lakh, 'step_lakh', step_lakh) order by from_lakh)
              from bid_steps),
    -- Lets a phone notice chat it missed while its live connection was down.
    'last_chat', (select jsonb_build_object('main', coalesce(max(id) filter (where room = 'main'), 0),
                                       'auction', coalesce(max(id) filter (where room = 'auction'), 0)) from chat_messages),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss)
  );
end $$;


-- Every purchase of the retentions and auctions, also of players traded away since.
create function public.auction_recap() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('player', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas,
            'participant_id', o.participant_id, 'price_lakh', o.price_lakh, 'via', o.acquired_via) order by o.price_lakh desc, pl.name), '[]')
          from ownerships o join players pl on pl.id = o.player_id
          where o.acquired_via in ('retained', 'marquee', 'auction', 'rtm'));
end $$;

create function public.rulebook() returns text
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select rulebook from games);
end $$;

create function public.admin_save_rulebook(p_text text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update games set rulebook = p_text where true;
end $$;

-- What an admin needs to run a game.
create function public.admin_game() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  return (select jsonb_build_object(
    'id', g.id, 'name', g.name, 'colour', g.colour, 'invite_code', g.invite_code, 'is_owner', _is_owner(),
    'phase', (select phase from game_settings), 'open_room', (select open_room from auction_state),
    'marquee', (select count(*) from marquee_players),
    'rooms', (select coalesce(jsonb_object_agg(r.room, r.j), '{}') from (
                select s.room, jsonb_build_object('total', count(*), 'left', count(*) filter (where l.status = 'queued'),
                                                  'started', bool_or(l.status <> 'queued')) j
                from auction_sets s join lots l on l.set_id = s.id group by s.room) r),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', p.id, 'code', p.franchise_code, 'display_name', p.display_name,
                'taken', p.user_id is not null, 'is_admin', p.is_admin, 'rtm_cards', p.rtm_cards,
                'players', _squad_count(p.id),
                'retained', (select count(*) from ownerships o where o.participant_id = p.id and o.acquired_via = 'retained'))
                order by p.franchise_code), '[]') from participants p),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'email', j.email, 'display_name', j.display_name,
                   'code', j.franchise_code) order by j.id), '[]') from join_requests j where j.status = 'pending'))
  from games g);
end $$;

create function public.admin_update_game(p_name text, p_colour text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update games set name = btrim(p_name), colour = p_colour where true;
end $$;

create function public.admin_add_team(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if (_settings()).phase in ('season', 'trade_window') then raise exception 'season_started'; end if;
  insert into participants (franchise_code, display_name, purse_lakh)
  values (p_code, 'Nobody yet', (_settings()).starting_purse_lakh);
exception when unique_violation then raise exception 'team_exists';
end $$;

create function public.admin_remove_team(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from participants where id = p_participant and user_id is not null) then raise exception 'team_taken'; end if;
  delete from participants where id = p_participant;
  if not found then raise exception 'participant_not_found'; end if;
exception when foreign_key_violation then raise exception 'team_in_use';
end $$;

-- Takes a person off a team. The team keeps its players and money for whoever comes next.
create function public.admin_free_team(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  p     participants;
begin
  select * into p from participants where id = p_participant for update;
  if not found then raise exception 'participant_not_found'; end if;
  if p.is_admin and not _is_owner() then raise exception 'owner_only'; end if;
  update participants set user_id = null, email = null, is_admin = false, display_name = 'Nobody yet' where id = p.id;
end $$;

create function public.owner_set_admin(p_participant uuid, p_admin boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_owner();
  update participants set is_admin = p_admin where id = p_participant;
  if not found then raise exception 'participant_not_found'; end if;
end $$;

-- A new link stops the old one from working. p_open false switches joining off.
create function public.admin_new_invite(p_open boolean) returns text
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  code  text := case when p_open then replace(gen_random_uuid()::text, '-', '') end;
begin
  update games set invite_code = code where true;
  return code;
end $$;

create function public.admin_decide_request(p_id int, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  r     join_requests;
begin
  select * into r from join_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'already_changed'; end if;
  if p_approve then
    if exists (select 1 from participants where user_id = r.user_id) then raise exception 'already_in_game'; end if;
    update participants set user_id = r.user_id, email = r.email, display_name = r.display_name
    where franchise_code = r.franchise_code and user_id is null;
    if not found then raise exception 'team_taken'; end if;
  end if;
  update join_requests set status = case when p_approve then 'approved' else 'declined' end where id = r.id;
end $$;

-- Across games (these run as the database owner, so each one checks and filters for itself) ---------

create function public.owner_create_game(p_name text, p_colour text) returns int
language plpgsql security definer set search_path = public as $$
declare gid int;
begin
  perform _require_owner();
  insert into games (name, colour) values (btrim(p_name), p_colour) returning id into gid;
  perform _new_game_rows(gid);
  return gid;
end $$;

-- The home page: the caller's games, and the next IPL match.
create function public.home() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  uid   uuid := auth.uid();
  nxt   matches;
  g     games;
  p     participants;
  board jsonb;
  pts   int;
  items jsonb := '[]';
begin
  if uid is null then raise exception 'signed_out'; end if;
  select * into nxt from matches where status = 'scheduled' and starts_at > now() - interval '4 hours' order by starts_at limit 1;
  for g in select * from games x where _is_owner() or exists (select 1 from participants where game_id = x.id and user_id = uid) order by x.id loop
    perform set_config('app.game_now', g.id::text, true);
    select * into p from participants where game_id = g.id and user_id = uid;
    board := leaderboard();
    select (r ->> 'points')::int into pts from jsonb_array_elements(board -> 'rows') r where (r ->> 'participant_id')::uuid = p.id;
    items := items || jsonb_build_object(
      'id', g.id, 'name', g.name, 'colour', g.colour, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner(),
      'phase', (select phase from game_settings where game_id = g.id),
      'open_room', (select open_room from auction_state where game_id = g.id),
      'teams', (select count(*) from participants where game_id = g.id),
      'points', pts,
      'rank', case when (board ->> 'matches_done')::int > 0 and p.id is not null then
                (select count(*) + 1 from jsonb_array_elements(board -> 'rows') r where (r ->> 'points')::int > pts) end,
      'requests', case when coalesce(p.is_admin, false) or _is_owner() then
                (select count(*) from join_requests where game_id = g.id and status = 'pending') else 0 end,
      'playing_next', (select coalesce(jsonb_agg(pl.name order by pl.name), '[]') from ownerships o join players pl on pl.id = o.player_id
                       where o.participant_id = p.id and o.valid_to is null and pl.ipl_team in (nxt.home, nxt.away)));
  end loop;
  perform set_config('app.game_now', '', true);
  return jsonb_build_object('is_owner', _is_owner(), 'games', items,
    'next_match', case when nxt.id is not null then
      jsonb_build_object('home', nxt.home, 'away', nxt.away, 'starts_at', nxt.starts_at, 'venue', nxt.venue) end,
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('game', x.name, 'code', j.franchise_code) order by j.id), '[]')
                from join_requests j join games x on x.id = j.game_id where j.user_id = uid and j.status = 'pending'));
end $$;

create function public.game_header(p_game int) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'colour', g.colour, 'is_owner', _is_owner(),
    'participant_id', p.id, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner())
  from games g left join participants p on p.game_id = g.id and p.user_id = auth.uid()
  where g.id = p_game and (p.id is not null or _is_owner())
$$;

-- What someone with the invite link sees: the game's name and which teams are free. Nothing else.
create function public.invite_info(p_code text) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('game_id', g.id, 'name', g.name, 'colour', g.colour,
    'member', exists (select 1 from participants where game_id = g.id and user_id = auth.uid()),
    'asked', (select franchise_code from join_requests where game_id = g.id and user_id = auth.uid() and status = 'pending'),
    'free', (select coalesce(jsonb_agg(franchise_code order by franchise_code), '[]') from participants where game_id = g.id and user_id is null))
  from games g where g.invite_code = p_code and auth.uid() is not null
$$;

create function public.ask_to_join(p_code text, p_team text, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare
  uid  uuid := auth.uid();
  gid  int := (select id from games where invite_code = p_code);
  mail text := (select lower(email) from auth.users where id = uid and email_confirmed_at is not null);
begin
  if uid is null or mail is null then raise exception 'signed_out'; end if;
  if gid is null then raise exception 'invite_closed'; end if;
  if exists (select 1 from participants where game_id = gid and user_id = uid) then raise exception 'already_in_game'; end if;
  if not exists (select 1 from participants where game_id = gid and franchise_code = p_team and user_id is null) then
    raise exception 'team_taken';
  end if;
  insert into join_requests (game_id, user_id, email, display_name, franchise_code) values (gid, uid, mail, btrim(p_name), p_team)
  on conflict (game_id, user_id) where status = 'pending' do update
    set display_name = excluded.display_name, franchise_code = excluded.franchise_code, created_at = now();
end $$;

create or replace function public._link_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null then
    update participants set user_id = new.id where lower(email) = lower(new.email) and user_id is null;
    update platform_owners set user_id = new.id where email = lower(new.email) and user_id is null;
  end if;
  return new;
end $$;

create or replace function public.admin_upsert_participant(p_franchise text, p_display_name text, p_email text,
                                                           p_is_admin boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  pid   uuid;
begin
  update participants set user_id = null
  where game_id = admin.game_id and franchise_code = p_franchise and email is distinct from lower(p_email);
  insert into participants (game_id, franchise_code, display_name, email, is_admin, purse_lakh)
  values (admin.game_id, p_franchise, p_display_name, lower(p_email), p_is_admin, (_settings()).starting_purse_lakh)
  on conflict (game_id, franchise_code) do update
    set display_name = excluded.display_name, email = excluded.email, is_admin = excluded.is_admin
  returning id into pid;
  update participants p set user_id = u.id
  from auth.users u
  where p.id = pid and p.user_id is null and lower(u.email) = lower(p_email) and u.email_confirmed_at is not null;
  return pid;
end $$;

-- Fixtures, abandoned matches and player links are shared by every game, so only the platform owner changes them.

create or replace function public.admin_load_fixtures(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  r record;
  old matches;
  n int := 0;
begin
  perform _require_owner();
  for r in select (x ->> 'match_no')::int as match_no, x ->> 'home' as home, x ->> 'away' as away,
                  (x ->> 'starts_at')::timestamptz as starts_at, nullif(x ->> 'venue', '') as venue, nullif(x ->> 'stage', '') as stage
           from jsonb_array_elements(p_rows) x loop
    if r.match_no is null or r.starts_at is null or r.home is null or r.away is null or r.home = r.away
       or (select count(*) from franchises where code in (r.home, r.away)) <> 2 then
      raise exception 'invalid_row';
    end if;
    select * into old from matches where match_no = r.match_no for update;
    if found then
      if old.status <> 'scheduled' then continue; end if;  -- never rewrite a match that has happened
      if (old.home, old.away) is distinct from (r.home, r.away) and exists (select 1 from power_cards where match_id = old.id) then
        raise exception 'has_power_cards' using detail = r.match_no::text;
      end if;
      update matches set home = r.home, away = r.away, starts_at = r.starts_at, venue = r.venue, stage = r.stage where id = old.id;
    else
      insert into matches (match_no, home, away, starts_at, venue, stage)
      values (r.match_no, r.home, r.away, r.starts_at, r.venue, r.stage);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.admin_set_abandoned(p_match_id integer, p_abandoned boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
begin
  perform _require_owner();
  update matches m set status_fixed = p_abandoned,
    status = case when p_abandoned then 'abandoned'
                  when exists (select 1 from match_points where match_id = m.id) then 'done' else 'scheduled' end
  where id = p_match_id;
  if not found then raise exception 'no_such_match'; end if;
end $$;

create or replace function public.admin_link_player(p_cricsheet_id text, p_player_id integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
begin
  perform _require_owner();
  if exists (select 1 from players where id = p_player_id and cricsheet_id is not null) then raise exception 'already_linked'; end if;
  update players set cricsheet_id = p_cricsheet_id where id = p_player_id;
  if not found then raise exception 'no_such_player'; end if;
end $$;


-- Live updates: one private channel per game ------------------------------------------------------

create or replace function public._broadcast_chat()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
begin
  perform realtime.send(
    to_jsonb(new) || jsonb_build_object(
      'display_name', (select display_name from participants where id = new.participant_id),
      'franchise_code', (select franchise_code from participants where id = new.participant_id)),
    'chat', 'auction:' || new.game_id, true);
  return null;
end $$;

create or replace function public._broadcast_lot()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
begin
  perform realtime.send(_lot_json(new), 'lot', 'auction:' || new.game_id, true);
  return null;
end $$;

create or replace function public._broadcast_squad()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare pid uuid;
begin
  if tg_table_name = 'participants' then
    pid := new.id;
  elsif tg_op = 'DELETE' then
    pid := old.participant_id;
  else
    pid := new.participant_id;
  end if;
  perform realtime.send(to_jsonb(ss), 'squad', 'auction:' || ss.game_id, true)
  from squad_summary ss where ss.participant_id = pid;
  return null;
end $$;


-- A room opened or closed, or the season began: phones read the game again at once.
create function public._broadcast_room() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(jsonb_build_object('changed', tg_table_name), 'room', 'auction:' || new.game_id, true);
  return null;
end $$;
create trigger broadcast_room after update of open_room on public.auction_state
  for each row when (old.open_room is distinct from new.open_room) execute function public._broadcast_room();
create trigger broadcast_phase after update of phase on public.game_settings
  for each row when (old.phase is distinct from new.phase) execute function public._broadcast_room();

create function public._may_listen(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from participants where user_id = auth.uid() and 'auction:' || game_id = p_topic)
      or (_is_owner() and p_topic like 'auction:%')
$$;
drop policy "participants listen to the auction channel" on realtime.messages;
create policy "participants listen to the auction channel" on realtime.messages for select to authenticated
  using (public._may_listen((select realtime.topic())));

create or replace function public.health_check() returns jsonb
language sql stable security definer set search_path = public as $$
  with ledger as (select participant_id, sum(delta_lakh)::int as total from purse_ledger group by participant_id)
  select jsonb_build_object(
    'db_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', (select string_agg(phase, ',' order by game_id) from game_settings),
    'participants', (select count(*) from participants),
    -- The most in any one game: each game may have one.
    'lots_on_block', (select coalesce(max(n), 0) from (select count(*) n from lots
                      where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') group by game_id) x),
    -- A running lot whose timer ended over a minute ago: nobody's screen advanced it.
    'overdue_lots', (select count(*) from lots
                     where status in ('live', 'rtm_offer', 'rtm_raise', 'rtm_decide')
                       and deadline < clock_timestamp() - interval '60 seconds'),
    'squads_over_max', (select count(*) from squad_summary where slots_left < 0),
    'overseas_over_max', (select count(*) from squad_summary where overseas_left < 0),
    -- Every purse must equal the starting purse plus its ledger.
    'purse_mismatches', (select count(*) from participants p join game_settings s on s.game_id = p.game_id
                         left join ledger l on l.participant_id = p.id
                         where p.purse_lakh <> s.starting_purse_lakh + coalesce(l.total, 0)))
$$;

-- Who runs what ----------------------------------------------------------------------------------

-- Functions that must see more than one game (or no game) stay with the database owner. All the others
-- run as game_rules, behind the wall.
grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proowner = current_user::regrole
             and p.prorettype <> 'trigger'::regtype
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') loop
    if f.name in ('_uid', '_is_owner', '_game', 'is_participant', '_new_game_rows', 'owner_create_game', 'home', 'game_header',
                  'invite_info', 'ask_to_join', 'admin_upsert_participant', 'admin_load_fixtures', 'admin_set_abandoned',
                  'admin_link_player', '_import_matches', '_may_listen', 'health_check') then
      execute format('revoke execute on function %s from public, anon', f.sig);
      execute format('grant execute on function %s to game_rules', f.sig);
    else
      execute format('revoke execute on function %s from public, anon', f.sig);
      execute format('alter function %s owner to game_rules', f.sig);
    end if;
    -- The app may call everything except the internal helpers.
    if f.name like '\_%' and f.name not in ('_game', '_may_listen') then
      execute format('revoke execute on function %s from authenticated', f.sig);
    else
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
revoke create on schema public from game_rules;
revoke execute on function public.home(), public.game_header(int), public.invite_info(text), public.ask_to_join(text, text, text) from anon;
grant execute on function public.health_check() to anon;

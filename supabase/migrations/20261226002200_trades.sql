-- Version 0.2.0: trades, times in the chat, and undo for fixtures and the forecast.

-- Trades ------------------------------------------------------------------------------------------

create table public.trades (
  id          int generated always as identity primary key,
  game_id     int  not null default public._game() references public.games (id) on delete cascade,
  from_id     uuid not null,
  to_id       uuid not null,
  from_lakh   int  not null default 0 check (from_lakh >= 0),
  to_lakh     int  not null default 0 check (to_lakh >= 0),
  status      text not null default 'open' check (status in ('open', 'accepted', 'ignored', 'withdrawn', 'ended', 'reversed')),
  created_at  timestamptz not null default clock_timestamp(),
  ends_at     timestamptz not null,
  answered_at timestamptz,
  counts_from timestamptz,          -- the Monday from which points go to the new team
  reversed_at timestamptz,
  check (from_id <> to_id),
  check (from_lakh = 0 or to_lakh = 0),
  unique (game_id, id),
  foreign key (game_id, from_id) references public.participants (game_id, id),
  foreign key (game_id, to_id)   references public.participants (game_id, id)
);
create index trades_by_game on public.trades (game_id, status);

create table public.trade_players (
  game_id   int  not null default public._game(),
  trade_id  int  not null,
  player_id int  not null references public.players (id),
  giver_id  uuid not null,
  old_row   bigint,                 -- the ownerships before and after, so a reversal is exact
  new_row   bigint,
  primary key (trade_id, player_id),
  foreign key (game_id, trade_id) references public.trades (game_id, id) on delete cascade,
  foreign key (game_id, giver_id) references public.participants (game_id, id)
);

-- Who did what and when. Rows are only ever added.
create table public.trade_log (
  id       bigint generated always as identity primary key,
  game_id  int  not null default public._game(),
  trade_id int  not null,
  what     text not null check (what in ('offered', 'accepted', 'ignored', 'withdrawn', 'ended', 'reversed')),
  actor    uuid,                    -- the signed-in person; null when an offer ended by itself
  at       timestamptz not null default clock_timestamp(),
  foreign key (game_id, trade_id) references public.trades (game_id, id) on delete cascade
);
create index trade_log_by_trade on public.trade_log (trade_id);

do $$
declare t text;
begin
  foreach t in array array['trades', 'trade_players', 'trade_log'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to game_rules', t);
    execute format('create policy "one game at a time" on public.%I to game_rules
                    using (game_id = (select public._game())) with check (game_id = (select public._game()))', t);
  end loop;
end $$;
grant usage on sequence public.trades_id_seq, public.trade_log_id_seq to game_rules;

-- Phones read the game again after any step. The message itself says nothing about the offer.
create trigger broadcast_trade after insert on public.trade_log
  for each row execute function public._broadcast_room();

-- The next Monday, 00:00 in India. On a Monday that is a week later.
create function public._next_monday() returns timestamptz language sql stable as $$
  select (date_trunc('week', now() at time zone 'Asia/Kolkata') + interval '7 days') at time zone 'Asia/Kolkata'
$$;

-- An offer nobody answered by Sunday night is over, also before anything has marked it so.
create function public._trade_status(t public.trades) returns text language sql stable as $$
  select case when t.status = 'open' and now() >= t.ends_at then 'ended' else t.status end
$$;

-- Everything that must be true when a trade is offered, and again when it is accepted.
create function public._check_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_give_lakh int, p_get_lakh int) returns void
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
  r record;
begin
  if _phase() <> 'season' then raise exception 'trades_closed'; end if;
  if coalesce(cardinality(p_give), 0) = 0 or coalesce(cardinality(p_get), 0) = 0 then raise exception 'players_both_sides'; end if;
  if p_give_lakh is null or p_get_lakh is null or p_give_lakh < 0 or p_get_lakh < 0 or (p_give_lakh > 0 and p_get_lakh > 0) then
    raise exception 'invalid_money';
  end if;
  if (select count(distinct x) from unnest(p_give || p_get) x) <> cardinality(p_give) + cardinality(p_get) then
    raise exception 'invalid_trade';
  end if;
  for r in select x.id, x.owner, pl.name from (select unnest(p_give) id, p_from as owner union all select unnest(p_get), p_to) x
           left join players pl on pl.id = x.id loop
    if not exists (select 1 from ownerships where player_id = r.id and participant_id = r.owner and valid_to is null) then
      raise exception 'player_moved_on' using detail = coalesce(r.name, r.id::text);
    end if;
  end loop;
  for r in select p.*, x.pays, x.gone, x.come from (values (p_from, p_give_lakh, p_give, p_get), (p_to, p_get_lakh, p_get, p_give)) x (pid, pays, gone, come)
           join participants p on p.id = x.pid loop
    if r.purse_lakh < r.pays then raise exception 'not_enough_money' using detail = r.franchise_code; end if;
    -- There is no minimum here: 18 players is a rule for the end of the auction.
    if cardinality(r.come) > cardinality(r.gone) and _squad_count(r.id) - cardinality(r.gone) + cardinality(r.come) > s.max_squad then
      raise exception 'squad_full' using detail = r.franchise_code;
    end if;
    if (select count(*) from players where id = any (r.come) and is_overseas) > (select count(*) from players where id = any (r.gone) and is_overseas)
       and (select count(*) from ownerships o join players pl on pl.id = o.player_id where o.participant_id = r.id and o.valid_to is null and pl.is_overseas)
           - (select count(*) from players where id = any (r.gone) and is_overseas)
           + (select count(*) from players where id = any (r.come) and is_overseas) > s.max_overseas then
      raise exception 'too_many_overseas' using detail = r.franchise_code;
    end if;
  end loop;
end $$;

create function public.trade_offer(p_to uuid, p_give int[], p_get int[], p_give_lakh int default 0, p_get_lakh int default 0) returns int
language plpgsql security definer set search_path = public as $$
declare
  me participants := _player();
  other participants;
  tid int;
begin
  if p_to = me.id then raise exception 'own_team'; end if;
  perform 1 from participants where id in (me.id, p_to) order by id for update;
  select * into other from participants where id = p_to;
  if not found or other.user_id is null then raise exception 'nobody_there'; end if;
  perform _check_trade(me.id, p_to, p_give, p_get, p_give_lakh, p_get_lakh);
  if (select count(*) from trades t where t.from_id = me.id and _trade_status(t) = 'open') >= 20 then raise exception 'too_many_offers'; end if;
  insert into trades (from_id, to_id, from_lakh, to_lakh, ends_at) values (me.id, p_to, p_give_lakh, p_get_lakh, _next_monday()) returning id into tid;
  insert into trade_players (trade_id, player_id, giver_id)
    select tid, x, me.id from unnest(p_give) x union all select tid, x, p_to from unnest(p_get) x;
  insert into trade_log (trade_id, what, actor) values (tid, 'offered', _uid());
  return tid;
end $$;

-- Locks both teams before the trade itself, so two trades of one team can never wait for each other.
create function public._lock_trade(p_id int) returns public.trades
language plpgsql set search_path = public as $$
declare t trades;
begin
  select * into t from trades where id = p_id;
  if not found then raise exception 'no_such_trade'; end if;
  perform 1 from participants where id in (t.from_id, t.to_id) order by id for update;
  select * into t from trades where id = p_id for update;
  return t;
end $$;

create function public.trade_answer(p_id int, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  t   trades := _lock_trade(p_id);
  mon timestamptz := _next_monday();
  r   record;
  o   ownerships;
  nid bigint;
begin
  if t.to_id <> me.id then raise exception 'no_such_trade'; end if;
  if _trade_status(t) <> 'open' then raise exception 'already_changed'; end if;
  if not coalesce(p_accept, false) then
    update trades set status = 'ignored', answered_at = clock_timestamp() where id = t.id;
    insert into trade_log (trade_id, what, actor) values (t.id, 'ignored', _uid());
    return;
  end if;

  perform _check_trade(t.from_id, t.to_id,
    (select array_agg(player_id) from trade_players where trade_id = t.id and giver_id = t.from_id),
    (select array_agg(player_id) from trade_players where trade_id = t.id and giver_id = t.to_id), t.from_lakh, t.to_lakh);

  -- The squad changes now. Matches before Monday still count for the old team, because points follow these dates.
  for r in select * from trade_players where trade_id = t.id order by player_id loop
    select * into o from ownerships where player_id = r.player_id and valid_to is null for update;
    update ownerships set valid_to = greatest(o.valid_from, mon) where id = o.id;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (o.player_id, case when r.giver_id = t.from_id then t.to_id else t.from_id end, o.price_lakh, 'trade', greatest(o.valid_from, mon))
    returning id into nid;
    update trade_players set old_row = o.id, new_row = nid where trade_id = t.id and player_id = r.player_id;
  end loop;
  if t.from_lakh > 0 then
    perform _apply_purse(t.from_id, -t.from_lakh, 'trade ' || t.id);
    perform _apply_purse(t.to_id, t.from_lakh, 'trade ' || t.id);
  elsif t.to_lakh > 0 then
    perform _apply_purse(t.to_id, -t.to_lakh, 'trade ' || t.id);
    perform _apply_purse(t.from_id, t.to_lakh, 'trade ' || t.id);
  end if;
  update trades set status = 'accepted', answered_at = clock_timestamp(), counts_from = mon where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'accepted', _uid());

  -- Other open offers with one of these players can't happen any more.
  for r in update trades x set status = 'ended', answered_at = clock_timestamp()
           where x.status = 'open' and x.id <> t.id
             and exists (select 1 from trade_players a join trade_players b on b.player_id = a.player_id where a.trade_id = x.id and b.trade_id = t.id)
           returning x.id loop
    insert into trade_log (trade_id, what) values (r.id, 'ended');
  end loop;
end $$;

create function public.trade_withdraw(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare
  me participants := _player();
  t  trades := _lock_trade(p_id);
begin
  if t.from_id <> me.id then raise exception 'no_such_trade'; end if;
  if _trade_status(t) <> 'open' then raise exception 'already_changed'; end if;
  update trades set status = 'withdrawn', answered_at = clock_timestamp() where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'withdrawn', _uid());
end $$;

-- Players and money go back. Points already earned stay with the team that had the player that day.
create function public.admin_reverse_trade(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  t     trades := _lock_trade(p_id);
  r     record;
  o     ownerships;
begin
  if t.status not in ('accepted', 'reversed') then raise exception 'no_such_trade'; end if; -- open offers are private
  if t.status <> 'accepted' then raise exception 'already_changed'; end if;
  for r in select tp.*, pl.name from trade_players tp join players pl on pl.id = tp.player_id where tp.trade_id = t.id loop
    select * into o from ownerships where id = r.new_row for update;
    if not found or o.valid_to is not null then raise exception 'player_moved_on' using detail = r.name; end if;
    if now() < t.counts_from then
      -- Nobody has scored for the new team yet: as if it never happened.
      delete from ownerships where id = r.new_row;
      update ownerships set valid_to = null where id = r.old_row;
    else
      update ownerships set valid_to = now() where id = r.new_row;
      insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from) values (o.player_id, r.giver_id, o.price_lakh, 'trade', now());
    end if;
  end loop;
  for r in select p.id, p.franchise_code, p.purse_lakh, x.back from (values (t.from_id, t.from_lakh - t.to_lakh), (t.to_id, t.to_lakh - t.from_lakh)) x (pid, back)
           join participants p on p.id = x.pid where x.back <> 0 loop
    if r.purse_lakh + r.back < 0 then raise exception 'not_enough_money' using detail = r.franchise_code; end if;
    perform _apply_purse(r.id, r.back, 'trade ' || t.id || ' reversed');
  end loop;
  update trades set status = 'reversed', reversed_at = clock_timestamp() where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'reversed', _uid());
end $$;

-- Your own offers, and every agreed trade. Nobody, admins included, gets other teams' offers.
create function public.trades_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return jsonb_build_object('open', _phase() = 'season',
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'from_id', t.from_id, 'to_id', t.to_id,
        'from_lakh', t.from_lakh, 'to_lakh', t.to_lakh, 'status', _trade_status(t),
        'created_at', t.created_at, 'ends_at', t.ends_at, 'answered_at', t.answered_at, 'reversed_at', t.reversed_at,
        'players', (select jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name, 'giver_id', tp.giver_id) order by pl.name)
                    from trade_players tp join players pl on pl.id = tp.player_id where tp.trade_id = t.id))
        order by coalesce(t.answered_at, t.created_at) desc, t.id desc), '[]')
      from trades t
      where t.status in ('accepted', 'reversed')
         or (me.id in (t.from_id, t.to_id) and coalesce(t.answered_at, t.ends_at) > now() - interval '14 days')));
end $$;

-- When someone leaves a game, nobody is left to answer.
create function public._end_offers() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  with gone as (update trades set status = 'ended', answered_at = clock_timestamp()
                where game_id = new.game_id and status = 'open' and new.id in (from_id, to_id) returning id)
  insert into trade_log (game_id, trade_id, what) select new.game_id, id, 'ended' from gone;
  return null;
end $$;
create trigger end_offers after update of user_id on public.participants
  for each row when (old.user_id is not null and new.user_id is null) execute function public._end_offers();

-- Matches look at who has the player on match day, which after a trade isn't always who has him now ---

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
    select o.participant_id into owner from ownerships o where o.player_id = t.id
      and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at);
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

create or replace function public.match_detail(p_match_id int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me participants := _me();
  m  matches;
begin
  select * into m from matches where id = p_match_id;
  if not found then raise exception 'no_such_match'; end if;
  if m.status = 'done' then
    return (select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team,
              'owner_id', s.participant_id, 'base', s.base, 'calculated', s.calculated, 'breakdown', s.breakdown,
              'corrected', s.corrected, 'killed', s.killed, 'surged', s.surged, 'points', s.points)
              order by s.points desc, pl.name), '[]')
            from _scored s join players pl on pl.id = s.player_id where s.match_id = m.id);
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team,
            'owner_id', o.participant_id,
            'killed', exists (select 1 from power_cards c where c.match_id = m.id and c.target_player_id = pl.id))
            order by pl.name), '[]')
          from players pl join ownerships o on o.player_id = pl.id and o.valid_from <= m.starts_at and (o.valid_to is null or o.valid_to > m.starts_at)
          where pl.ipl_team in (m.home, m.away));
end $$;

create or replace function public.home()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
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
      'phase', _phase(),
      'open_room', (select open_room from auction_state where game_id = g.id),
      'teams', (select count(*) from participants x where x.game_id = g.id
                and (x.user_id is not null or exists (select 1 from ownerships o where o.participant_id = x.id and o.valid_to is null))),
      'points', pts,
      'rank', case when (board ->> 'matches_done')::int > 0 and p.id is not null then
                (select count(*) + 1 from jsonb_array_elements(board -> 'rows') r where (r ->> 'points')::int > pts) end,
      'requests', case when coalesce(p.is_admin, false) or _is_owner() then
                (select count(*) from join_requests where game_id = g.id and status = 'pending') else 0 end,
      'leaving', case when coalesce(p.is_admin, false) or _is_owner() then
                   (select count(*) from participants x where x.game_id = g.id and x.leave_asked_at is not null) else 0 end,
      'playing_next', (select coalesce(jsonb_agg(pl.name order by pl.name), '[]') from ownerships o join players pl on pl.id = o.player_id
                       where o.participant_id = p.id and o.valid_from <= nxt.starts_at and (o.valid_to is null or o.valid_to > nxt.starts_at)
                         and pl.ipl_team in (nxt.home, nxt.away)));
  end loop;
  perform set_config('app.game_now', '', true);
  return jsonb_build_object('is_owner', _is_owner(), 'games', items,
    'next_match', case when nxt.id is not null then
      jsonb_build_object('home', nxt.home, 'away', nxt.away, 'starts_at', nxt.starts_at, 'venue', nxt.venue) end,
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('game', x.name, 'code', j.franchise_code) order by j.id), '[]')
                from join_requests j join games x on x.id = j.game_id where j.user_id = uid and j.status = 'pending'));
end $$;

-- A sale can't be undone under a player who has been traded since.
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

  if exists (select 1 from ownerships where event_id = e.id and valid_to is not null) then raise exception 'season_started'; end if;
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
    'phase', _phase(),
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
    -- Changes when a trade this person may see changes.
    'trades', (select coalesce(max(l.id), 0) from trade_log l join trades t on t.id = l.trade_id
               where t.status in ('accepted', 'reversed') or me.id in (t.from_id, t.to_id)),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or _squad_count(p.id) > 0)))
  );
end $$;

-- Times in the chat ------------------------------------------------------------------------------

create or replace function public.chat_feed(p_room text default 'main', p_limit int default 80) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(f.item order by f.at, f.item ->> 'key'), '[]')
    from (
      select x.at, x.item from (
        select m.created_at as at,
               jsonb_build_object('key', 'm' || m.id, 'id', m.id, 'participant_id', m.participant_id, 'body', m.body, 'created_at', m.created_at) as item
        from (select * from chat_messages where room = p_room and (room = 'main' or created_at >= _auction_chat_since())
              order by id desc limit least(p_limit, 200)) m
        union all
        select e.created_at,
               jsonb_build_object('key', 's' || e.id, 'player', pl.name, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh, 'created_at', e.created_at)
        from (select distinct on (lot_id) * from auction_events
              where p_room = 'auction' and undone_at is null and (kind like '%\_sold' or kind like '%\_unsold' or kind like 'rtm\_%' or kind = 'match_lapsed')
              order by lot_id, id desc) e
        join lots l on l.id = e.lot_id and l.status in ('sold', 'unsold')
        join players pl on pl.id = l.player_id
        where e.created_at >= _auction_chat_since()
      ) x order by x.at desc limit least(p_limit, 200)
    ) f);
end $$;

-- Fixtures: undo and download ---------------------------------------------------------------------

create table public.fixture_backups (
  id         int generated always as identity primary key,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.fixture_backups enable row level security;
revoke all on public.fixture_backups from anon, authenticated, game_rules;

create function public._fixtures() returns jsonb language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('match_no', match_no, 'home', home, 'away', away, 'starts_at', starts_at, 'venue', venue, 'stage', stage)
                            order by match_no), '[]') from matches where status = 'scheduled' and match_no is not null
$$;

create or replace function public._apply_fixtures(p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  r record;
  old matches;
  n int := 0;
begin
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

create or replace function public.admin_load_fixtures(p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
begin
  perform _require_owner();
  insert into fixture_backups (data) values (_fixtures());
  return _apply_fixtures(p_rows);
end $$;

-- Puts back the fixtures from before the last load. Doing it twice brings the load back.
-- Matches that have been played, or have a card on them, are never touched.
create function public.admin_undo_fixtures() returns void
language plpgsql security definer set search_path = public as $$
declare
  b fixture_backups;
  n int;
begin
  perform _require_owner();
  select * into b from fixture_backups order by id desc limit 1 for update;
  if not found then raise exception 'no_backup'; end if;
  insert into fixture_backups (data) values (_fixtures());
  select m.match_no into n from matches m join power_cards c on c.match_id = m.id
  where m.status = 'scheduled' and m.match_no is not null
    and not exists (select 1 from jsonb_array_elements(b.data) x where (x ->> 'match_no')::int = m.match_no) limit 1;
  if found then raise exception 'has_power_cards' using detail = n::text; end if;
  delete from matches m where m.status = 'scheduled' and m.match_no is not null
    and not exists (select 1 from jsonb_array_elements(b.data) x where (x ->> 'match_no')::int = m.match_no);
  perform _apply_fixtures(b.data);
end $$;

create function public.admin_fixtures() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_owner();
  return jsonb_build_object('rows', _fixtures(), 'backup', exists (select 1 from fixture_backups));
end $$;

-- Forecast: undo, download, and how old it is -------------------------------------------------------

alter table public.forecast add column previous jsonb;

create or replace function public.admin_load_forecast(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare me participants := _me();
begin
  perform _require_owner();
  if jsonb_typeof(p -> 'teams') is distinct from 'array' or jsonb_typeof(p -> 'players') is distinct from 'array' then
    raise exception 'invalid_forecast';
  end if;
  insert into forecast (game_id, teams, players) values (me.game_id, p -> 'teams', p -> 'players')
  on conflict (game_id) do update set teams = excluded.teams, players = excluded.players, loaded_at = now(),
    previous = jsonb_build_object('teams', forecast.teams, 'players', forecast.players, 'loaded_at', forecast.loaded_at);
end $$;

-- Back to the one before. With nothing before it, the forecast is taken away.
create function public.admin_undo_forecast() returns void
language plpgsql security definer set search_path = public as $$
declare f forecast;
begin
  perform _require_owner();
  select * into f from forecast for update;
  if not found then raise exception 'no_backup'; end if;
  if f.previous is null then delete from forecast where true; return; end if;
  update forecast set teams = f.previous -> 'teams', players = f.previous -> 'players', loaded_at = (f.previous ->> 'loaded_at')::timestamptz,
    previous = jsonb_build_object('teams', f.teams, 'players', f.players, 'loaded_at', f.loaded_at) where true;
end $$;

create or replace function public.forecast_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select jsonb_build_object('teams', f.teams, 'players', case when _is_owner() then f.players end, 'loaded_at', f.loaded_at,
    -- Squads that changed after the forecast was made.
    'trades_since', (select count(*) from trades t where t.status = 'accepted' and t.answered_at > f.loaded_at),
    'previous', _is_owner() and f.previous is not null,
    'playing', exists (select 1 from matches where status = 'done' and starts_at > now() - interval '14 days')) from forecast f);
end $$;

-- Who runs what -------------------------------------------------------------------------------------

grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('_next_monday', '_trade_status', '_check_trade', '_lock_trade', 'trade_offer', 'trade_answer', 'trade_withdraw',
                               'admin_reverse_trade', 'trades_view', 'admin_undo_forecast') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('alter function %s owner to game_rules', f.sig);
    if f.name like '\_%' then execute format('revoke execute on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;
revoke execute on function public._fixtures(), public._apply_fixtures(jsonb), public._end_offers() from public, anon, authenticated;
revoke execute on function public.admin_undo_fixtures(), public.admin_fixtures() from public, anon;
grant execute on function public.admin_undo_fixtures(), public.admin_fixtures() to authenticated;

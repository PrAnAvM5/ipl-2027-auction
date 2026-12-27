-- A team that can't play any more, and trades with money alone on one side.

-- An admin puts a team out, or the app does when the first IPL match starts and the team has fewer than 18 players.
-- Its players become unsold at once. `out_squad` remembers them, so a mistake can be taken back.
alter table public.participants add column out_at timestamptz, add column out_squad jsonb;
alter table public.game_settings add column short_checked_at timestamptz; -- the automatic check happens once per game

-- Players of a team that is out. They stay out of this auction's sets and wait for the Mini Auction.
create function public._parked() returns setof int language sql stable set search_path = public as $$
  select (x ->> 'player_id')::int from participants p, jsonb_array_elements(p.out_squad) x where p.out_at is not null
$$;
create function public._put_out(p_participant uuid) returns void
language plpgsql set search_path = public as $$
declare
  t record;
  -- Before the first points a squad simply goes. After that its history decides who got which points.
  scored boolean := exists (select 1 from matches where status = 'done');
begin
  update participants set out_at = clock_timestamp(), leave_asked_at = null, out_squad = (
    select coalesce(jsonb_agg(to_jsonb(o) || jsonb_build_object('closed', scored) order by o.id), '[]')
    from ownerships o where o.participant_id = p_participant and o.valid_to is null) where id = p_participant;
  if scored then update ownerships set valid_to = greatest(valid_from, now()) where participant_id = p_participant and valid_to is null;
  else delete from ownerships where participant_id = p_participant and valid_to is null; end if;
  for t in update trades set status = 'ended', answered_at = clock_timestamp()
           where status = 'open' and p_participant in (from_id, to_id) returning id loop
    insert into trade_log (trade_id, what) values (t.id, 'ended');
  end loop;
  update replacements set status = 'withdrawn', decided_at = clock_timestamp() where participant_id = p_participant and status = 'open';
end $$;
create function public._bring_back(p_participant uuid) returns void
language plpgsql set search_path = public as $$
declare
  p    participants;
  name text;
begin
  select * into p from participants where id = p_participant for update;
  select pl.name into name from jsonb_array_elements(p.out_squad) x join ownerships o on o.player_id = (x ->> 'player_id')::int and o.valid_to is null
    join players pl on pl.id = o.player_id limit 1;
  if found then raise exception 'player_taken' using detail = name; end if;
  update participants set out_at = null, out_squad = null where id = p.id;
  update ownerships set valid_to = null where id in (select (x ->> 'id')::bigint from jsonb_array_elements(p.out_squad) x where (x ->> 'closed')::boolean);
  insert into ownerships (id, player_id, participant_id, price_lakh, acquired_via, event_id, valid_from) overriding system value
    select o.id, o.player_id, o.participant_id, o.price_lakh, o.acquired_via, o.event_id, o.valid_from
    from jsonb_array_elements(p.out_squad) x, jsonb_populate_record(null::ownerships, x) o where not (x ->> 'closed')::boolean;
end $$;

create function public.admin_disqualify(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  p     participants;
begin
  perform 1 from auction_state for update;
  select * into p from participants where id = p_participant for update;
  if not found then raise exception 'participant_not_found'; end if;
  if p.out_at is not null then raise exception 'already_changed'; end if;
  if p.is_admin and not _is_owner() then raise exception 'owner_only'; end if;
  if _busy_in_lot(p.id) then raise exception 'lot_in_progress'; end if;
  perform _put_out(p.id);
end $$;
create function public.admin_undo_disqualify(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  perform 1 from auction_state for update;
  if not exists (select 1 from participants where id = p_participant and out_at is not null) then raise exception 'already_changed'; end if;
  perform _bring_back(p_participant);
end $$;

-- The first IPL match. A date long gone is last year's list or a typing mistake, so it puts nobody out.
create function public._first_match() returns timestamptz language sql stable set search_path = public as $$
  select min(starts_at) from matches where status <> 'abandoned'
$$;
create function public._short_check_due() returns boolean language sql stable set search_path = public as $$
  select coalesce((select short_checked_at from game_settings) is null and _first_match() between now() - interval '14 days' and now(), false)
$$;
-- Phones ask for this when room_state() says it is due. The answer is decided here, once.
create function public.season_check() returns int
language plpgsql security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings;
  p  participants;
  n  int := 0;
begin
  select * into s from game_settings for update;
  if not _short_check_due() then return 0; end if;
  update game_settings set short_checked_at = clock_timestamp() where true;
  -- A game still busy with its auction, like a test, is left to its admins.
  if _phase() <> 'season' then return 0; end if;
  for p in select * from participants x where x.out_at is null and (x.user_id is not null or _squad_count(x.id) > 0) and _squad_count(x.id) < s.min_squad order by x.id for update loop
    perform _put_out(p.id);
    n := n + 1;
  end loop;
  return n;
end $$;
create trigger broadcast_out after update of out_at on public.participants
  for each row when (old.out_at is distinct from new.out_at) execute function public._broadcast_room();

create or replace view public.auction_pool with (security_invoker = true) as
select g.game_id, pl.*
from game_settings g cross join players pl
where not exists (select 1 from marquee_players m where m.game_id = g.game_id and m.player_id = pl.id)
  and not exists (select 1 from ownerships o where o.game_id = g.game_id and o.player_id = pl.id and o.valid_to is null)
  and not exists (select 1 from participants p, jsonb_array_elements(p.out_squad) x
                  where p.game_id = g.game_id and p.out_at is not null and (x ->> 'player_id')::int = pl.id);

create or replace function public._pool(p_room text) returns setof int
language sql stable set search_path = public as $$
  select id from auction_pool where p_room = 'main'
  union all
  select m.player_id from marquee_players m where p_room = 'marquee'
    and not exists (select 1 from ownerships o where o.player_id = m.player_id and o.valid_to is null)
    and m.player_id not in (select _parked())
$$;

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
    and not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null)
    and pl.id not in (select _parked());
  get diagnostics n = row_count;
  if n = 0 then delete from auction_sets where id = set_id; end if;
  return n;
end $$;

create or replace function public._eligibility(p_participant uuid, p_player int, p_amount int) returns text
language plpgsql stable set search_path = public as $$
declare
  s game_settings := _settings();
begin
  if (select out_at from participants where id = p_participant) is not null then return 'team_out'; end if;
  if _squad_count(p_participant) >= s.max_squad then
    return 'squad_full';
  end if;
  if (select is_overseas from players where id = p_player)
     and _overseas_count(p_participant) >= s.max_overseas then
    return 'overseas_full';
  end if;
  if p_amount > (select purse_lakh from participants where id = p_participant) then
    return 'insufficient_purse';
  end if;
  return null;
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
  if _phase() <> 'season' then raise exception 'season_not_started'; end if;
  if me.out_at is not null then raise exception 'team_out'; end if;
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

create or replace function public.admin_record_retentions(p_participant uuid, p_players int[], p_prices int[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin  participants := _require_admin();
  me     participants;
  pl     players;
  o      ownerships;
  capped int := 0;
  other  int := 0;
  price  int;
  total  int := 0;
begin
  select * into me from participants where id = p_participant for update;
  if not found then raise exception 'participant_not_found'; end if;
  if me.out_at is not null then raise exception 'team_out'; end if;
  perform _no_player_up();
  if _auction_begun() then raise exception 'retentions_locked'; end if;
  if coalesce(array_length(p_players, 1), 0) > 6 then raise exception 'too_many_retentions'; end if;

  for o in select * from ownerships where participant_id = me.id and acquired_via = 'retained' loop
    delete from ownerships where id = o.id;
    perform _apply_purse(me.id, o.price_lakh, 'retention changed', o.player_id);
  end loop;

  for i in 1 .. coalesce(array_length(p_players, 1), 0) loop
    select * into pl from players where id = p_players[i];
    if not found then raise exception 'player_not_found'; end if;
    if pl.ipl_team <> me.franchise_code then raise exception 'not_from_own_franchise'; end if;
    if pl.is_capped then
      capped := capped + 1;
      if capped > 5 then raise exception 'too_many_capped'; end if;
      price := (array[1800, 1400, 1100, 1800, 1400])[capped];
    else
      other := other + 1;
      if other > 2 then raise exception 'too_many_uncapped'; end if;
      price := 400;
    end if;
    price := coalesce(p_prices[i], price);
    if price < 0 then raise exception 'invalid_row'; end if;
    if exists (select 1 from ownerships where player_id = pl.id and valid_to is null) then raise exception 'player_already_owned'; end if;
    if price > (select purse_lakh from participants where id = me.id) then raise exception 'over_purse' using detail = me.franchise_code; end if;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (pl.id, me.id, price, 'retained', '2026-12-01 00:00+05:30');
    perform _apply_purse(me.id, -price, 'retention', pl.id);
    delete from lots where player_id = pl.id and status = 'queued';
    total := total + price;
  end loop;

  update participants set rtm_cards = greatest(0, 6 - capped - other
    - (select count(*) from ownerships where participant_id = me.id and acquired_via = 'rtm')) where id = me.id;
  return total;
end $$;

create or replace function public._empty_team(p_participant uuid) returns void
language sql set search_path = public as $$
  delete from ownerships where participant_id = p_participant;
  delete from purse_ledger where participant_id = p_participant;
  update participants set purse_lakh = (_settings()).starting_purse_lakh, out_at = null, out_squad = null where id = p_participant;
$$;

create or replace function public.admin_clear_auction(p_word text) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  t     participants;
  r     record;
begin
  if upper(btrim(coalesce(p_word, ''))) <> 'YES' then raise exception 'wrong_word'; end if;
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;
  -- Points that were scored belong to these squads.
  if _phase() = 'season' and exists (select 1 from matches where status = 'done') then raise exception 'season_started'; end if;
  perform 1 from auction_state for update;
  perform _backup('clear');
  -- A new start for everyone, also for a team that was out.
  for t in select * from participants where out_at is not null loop perform _bring_back(t.id); end loop;
  update auction_state set open_room = null, current_lot_id = null, finished = false where true;
  delete from auction_sets where true;
  for t in select * from participants loop
    create temporary table if not exists kept (player_id int, price_lakh int) on commit drop;
    delete from kept where true;
    insert into kept select player_id, price_lakh from ownerships where participant_id = t.id and acquired_via = 'retained' order by id;
    perform _empty_team(t.id);
    for r in select * from kept loop
      insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
      values (r.player_id, t.id, r.price_lakh, 'retained', '2026-12-01 00:00+05:30');
      perform _apply_purse(t.id, -r.price_lakh, 'retention', r.player_id);
    end loop;
    update participants set rtm_cards = greatest(0, 6 - (select count(*) from kept)) where id = t.id;
  end loop;
  perform _ensure_sets();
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

  if exists (select 1 from ownerships where event_id = e.id and valid_to is not null) then raise exception 'season_started'; end if;
  if exists (select 1 from purse_ledger pay join participants p on p.id = pay.participant_id where pay.event_id = e.id and p.out_at is not null) then raise exception 'team_out'; end if;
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


-- Each side gives something: players, money, or both players and money from one side. Money for a player is a trade too.
create or replace function public._check_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_give_lakh int, p_get_lakh int) returns void
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
  r record;
begin
  if _phase() <> 'season' then raise exception 'trades_closed'; end if;
  p_give := coalesce(p_give, '{}');
  p_get := coalesce(p_get, '{}');
  if p_give_lakh is null or p_get_lakh is null or p_give_lakh < 0 or p_get_lakh < 0 or (p_give_lakh > 0 and p_get_lakh > 0) then
    raise exception 'invalid_money';
  end if;
  if (cardinality(p_give) = 0 and p_give_lakh = 0) or (cardinality(p_get) = 0 and p_get_lakh = 0) then raise exception 'one_side_empty'; end if;
  if exists (select 1 from participants where id in (p_from, p_to) and out_at is not null) then raise exception 'team_out'; end if;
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
    if _squad_count(r.id) - cardinality(r.gone) + cardinality(r.come) < s.min_squad then
      raise exception 'squad_short' using detail = r.franchise_code;
    end if;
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
    -- These two change when a chat or a replacement this person may see changes.
    'chats', (select coalesce(max(m.id), 0) from team_messages m where me.id in (m.from_id, m.to_id)),
    'replacements', (select coalesce(max(floor(extract(epoch from greatest(r.created_at, r.decided_at, r.reversed_at)) * 1000)), 0) from replacements r
                     where r.status in ('approved', 'reversed') or r.participant_id = me.id or coalesce(me.is_admin, false) or _is_owner())
                  -- A team that goes out moves its players as well.
                  + (select coalesce(sum(floor(extract(epoch from out_at))), 0) from participants),
    'out', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.out_at is not null),
    'first_match', _first_match(),
    'check_due', _short_check_due(),
    -- Teams with a person behind them, so the app only offers a chat or a trade where someone can answer.
    'taken', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.user_id is not null),
    -- Changes when the sets change.
    'sets', (select coalesce(max(id), 0) + count(*) from lots),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or p.out_at is not null or _squad_count(p.id) > 0)))
  );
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
        'participant_id', p.id, 'out', p.out_at is not null, 'points', coalesce(t.points, 0), 'last_day_points', coalesce(t.last_points, 0),
        'surges_left', _cards_left(p.id, 'surge'), 'kills_left', _cards_left(p.id, 'kill'))
        order by p.out_at is not null, coalesce(t.points, 0) desc, p.franchise_code), '[]')
      from participants p
      left join (select participant_id, sum(points) as points,
                        sum(points) filter (where (starts_at at time zone 'Asia/Kolkata')::date = last) as last_points
                 from _scored group by participant_id) t on t.participant_id = p.id
      where (p.user_id is not null or p.out_at is not null or _squad_count(p.id) > 0)));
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
      'rank', case when (board ->> 'matches_done')::int > 0 and p.id is not null and p.out_at is null then
                (select count(*) + 1 from jsonb_array_elements(board -> 'rows') r where (r ->> 'points')::int > pts and not (r ->> 'out')::boolean) end,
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

create or replace function public.admin_game()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare admin participants := _require_admin();
begin
  return (select jsonb_build_object(
    'id', g.id, 'name', g.name, 'colour', g.colour, 'invite_code', g.invite_code, 'is_owner', _is_owner(),
    'phase', _phase(), 'open_room', (select open_room from auction_state),
    'marquee', (select coalesce(jsonb_agg(player_id), '[]') from marquee_players),
    'backup', (select jsonb_build_object('reason', b.reason, 'at', b.created_at) from squad_backups b order by b.id desc limit 1),
    'rooms', (select coalesce(jsonb_object_agg(r.room, r.j), '{}') from (
                select s.room, jsonb_build_object('total', count(*), 'left', count(*) filter (where l.status = 'queued'),
                                                  'started', bool_or(l.status <> 'queued')) j
                from auction_sets s join lots l on l.set_id = s.id group by s.room) r),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', p.id, 'code', p.franchise_code, 'display_name', p.display_name,
                'taken', p.user_id is not null, 'is_admin', p.is_admin, 'leaving', p.leave_asked_at is not null, 'out', p.out_at is not null, 'rtm_cards', p.rtm_cards,
                'players', _squad_count(p.id),
                'retained', (select count(*) from ownerships o where o.participant_id = p.id and o.acquired_via = 'retained'))
                order by p.franchise_code), '[]') from participants p),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'email', j.email, 'display_name', j.display_name,
                   'code', j.franchise_code) order by j.id), '[]') from join_requests j where j.status = 'pending'))
  from games g);
end $$;


grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select oid::regprocedure as sig, proname from pg_proc where pronamespace = 'public'::regnamespace
             and proname in ('_parked', '_put_out', '_bring_back', 'admin_disqualify', 'admin_undo_disqualify', '_first_match', '_short_check_due', 'season_check') loop
    execute format('alter function %s owner to game_rules', f.sig);
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    if f.proname not like '\_%' then execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;

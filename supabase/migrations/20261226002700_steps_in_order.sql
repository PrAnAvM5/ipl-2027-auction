-- The game's steps in their order: retentions, marquee set, main sets, finished, trades. Nothing goes back by accident.

-- An admin can call the auction finished with players still waiting. They count as unsold, and opening the auction
-- again carries on where it stopped.
alter table public.auction_state add column finished boolean not null default false;

create or replace function public._phase() returns text
language sql stable security definer set search_path = public as $$
  select case
    when (select open_room from auction_state) is not null then 'auction'
    when not exists (select 1 from ownerships where acquired_via <> 'retained') then 'setup'
    when (select finished from auction_state) or exists (select 1 from matches where status = 'done') then 'season'
    -- Nobody was up in the app. Players bought in a main auction mean it was held somewhere else.
    when not exists (select 1 from lots where status <> 'queued') then
      case when exists (select 1 from ownerships where acquired_via not in ('retained', 'marquee', 'rtm')) then 'season' else 'auction' end
    when exists (select 1 from lots where status = 'queued') then 'auction'
    when not exists (select 1 from auction_sets where room = 'main') then 'auction'
    else 'season' end
$$;

-- The first player was up, or players were bought elsewhere: retentions and the marquee list are settled.
create function public._auction_begun() returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from lots where status <> 'queued') or exists (select 1 from ownerships where acquired_via <> 'retained')
$$;

create function public.admin_finish_auction() returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  perform 1 from auction_state for update;
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then raise exception 'lot_in_progress'; end if;
  if not _auction_begun() then raise exception 'nothing_auctioned'; end if;
  update auction_state set open_room = null, current_lot_id = null, finished = true where true;
end $$;

create or replace function public._sync_sets() returns void
language plpgsql set search_path = public as $$
declare
  s    game_settings := _settings();
  rm   text;
  pool int[];
  open boolean[] := array[not _room_started('marquee'), not _room_started('main')];
  free int[];
  r    record;
  sid  int;
begin
  -- Runs after every sale and every loaded player, so everything is looked up once.
  if not exists (select 1 from auction_sets) then return; end if;
  delete from lots where status = 'queued' and player_id in (select player_id from ownerships where valid_to is null);
  if (select finished from auction_state) then return; end if;
  for i in 1 .. 2 loop
    continue when not open[i];
    rm := (array['marquee', 'main'])[i];
    pool := array(select _pool(rm));
    delete from lots l using auction_sets x where x.id = l.set_id and x.room = rm and l.status = 'queued' and l.player_id <> all (pool);
  end loop;
  for i in 1 .. 2 loop
    rm := (array['marquee', 'main'])[i];
    continue when not open[i] or not exists (select 1 from auction_sets where room = rm);
    free := array(select _pool(rm) except select player_id from lots where status not in ('sold', 'unsold'));
    continue when cardinality(free) = 0;
    for r in select id, is_capped from players where id = any (free) order by random() loop
      select x.id into sid from auction_sets x left join lots l on l.set_id = x.id where x.room = rm group by x.id, x.ordinal order by count(l.id), x.ordinal limit 1;
      insert into lots (set_id, ordinal, player_id, base_lakh)
      values (sid, (select coalesce(max(ordinal), 0) + 1 from lots where set_id = sid), r.id, case when r.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end);
    end loop;
  end loop;
end $$;

create or replace function public.admin_open_room(p_room text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if p_room is not null and p_room not in ('marquee', 'main') then raise exception 'invalid_room'; end if;
  perform 1 from auction_state for update;
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  if p_room is not null and not _room_started(p_room) then
    perform _sync_sets();
    if not exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = p_room) then
      perform _deal_sets(p_room, case p_room when 'marquee' then 1 else least(5, greatest(1, (select count(*)::int from _pool('main')))) end);
    end if;
    perform _ensure_sets(); -- the other room's sets are shown too
  end if;
  update auction_state set open_room = p_room, current_lot_id = null, finished = finished and p_room is null where true;
end $$;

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

create or replace function public.admin_set_marquee(p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from lots where status <> 'queued') then
    raise exception 'marquee_started';
  end if;
  delete from marquee_players where true;
  insert into marquee_players (player_id) select distinct unnest(p_players);
  perform _ensure_sets();
  return (select count(*) from marquee_players);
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

create or replace function public.sets_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings := _settings();
  -- An auction held somewhere else has no sets to show.
  done boolean := (select finished from auction_state);
  held_elsewhere boolean := _phase() = 'season' and not exists (select 1 from lots where status <> 'queued');
begin
  return jsonb_build_object('can_plan', _can_plan(), 'begun', _auction_begun(), 'pool', (select count(*) from _pool('main')),
    'retained', (select count(*) from ownerships where acquired_via = 'retained' and valid_to is null), 'sets', (
    select coalesce(jsonb_agg(x.j order by x.room = 'main', x.ordinal), '[]') from (
      select a.room, a.ordinal, jsonb_build_object('id', a.id, 'room', a.room, 'name', a.name, 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', l.base_lakh, 'status', case when done and l.status = 'queued' then 'unsold' else l.status::text end, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh) order by l.ordinal)) j
      from auction_sets a join lots l on l.set_id = a.id join players pl on pl.id = l.player_id where not held_elsewhere group by a.id
      union all
      -- The marquee set is dealt when its room opens. Until then this is who will be in it.
      select 'marquee', 1, jsonb_build_object('id', 0, 'room', 'marquee', 'name', 'Marquee set', 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end, 'status', 'queued', 'sold_to', null, 'sold_lakh', null) order by pl.name))
      from _pool('marquee') i join players pl on pl.id = i
      where not exists (select 1 from auction_sets where room = 'marquee') and _phase() <> 'season' having count(*) > 0) x));
end $$;

-- A team nobody plays can't answer, so it is never asked.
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
  where pl.id = l.player_id and _room_of(l) = 'marquee' and p.rtm_cards > 0 and p.user_id is not null and p.id <> l.leader_id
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

-- Fewer doors: these admin calls are not used by the app any more, and a co-admin could have changed his own money
-- or squad with them from outside it.
do $$
declare f record;
begin
  for f in select oid::regprocedure as sig from pg_proc where pronamespace = 'public'::regnamespace
             and proname in ('admin_set_phase', 'admin_adjust_purse', 'admin_assign_player', 'admin_release_player', 'admin_add_team', 'admin_remove_team',
                             'admin_set_rtm_cards', 'admin_upsert_participant') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
end $$;

grant create on schema public to game_rules;
alter function public._auction_begun() owner to game_rules;
alter function public.admin_finish_auction() owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._auction_begun(), public.admin_finish_auction() from public, anon, authenticated;
grant execute on function public.admin_finish_auction() to authenticated;

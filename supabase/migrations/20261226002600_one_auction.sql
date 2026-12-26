-- One auction: the marquee set first, then the main sets. All sets exist from the moment a game does.

-- Sets now exist before anything happens, so they can't be what tells the phases apart any more.
create or replace function public._phase() returns text
language sql stable security definer set search_path = public as $$
  select case
    when (select open_room from auction_state) is not null then 'auction'
    when not exists (select 1 from ownerships where acquired_via <> 'retained') then 'setup'
    when exists (select 1 from matches where status = 'done') then 'season'
    -- Nobody was up in the app. Players bought in a main auction mean it was held somewhere else.
    when not exists (select 1 from lots where status <> 'queued') then
      case when exists (select 1 from ownerships where acquired_via not in ('retained', 'marquee', 'rtm')) then 'season' else 'auction' end
    when exists (select 1 from lots where status = 'queued') then 'auction'
    when not exists (select 1 from auction_sets where room = 'main') then 'auction'
    else 'season' end
$$;

drop function public._sync_sets(text) cascade;
-- Nobody who has a team is ever in a set. Until a room's first player is up, whoever is free again also joins its
-- smallest set. Taking out comes first for both rooms, because a player can move from one to the other.
create function public._sync_sets() returns void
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
create or replace function public._pool_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if _game() is not null then perform _sync_sets(); end if;
  return null;
end $$;

-- Deals whatever is missing: one marquee set and five main sets.
create function public._ensure_sets() returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if _game() is null or _phase() = 'season' then return; end if;
  if not exists (select 1 from auction_sets where room = 'marquee') and exists (select _pool('marquee')) then perform _deal_sets('marquee', 1); end if;
  n := (select count(*) from _pool('main'));
  if n > 0 and not exists (select 1 from auction_sets where room = 'main') and _can_plan() then perform _deal_sets('main', least(5, n)); end if;
end $$;

create or replace function public._new_game_rows(p_game int) returns void language plpgsql set search_path = public as $$
declare before text := current_setting('app.game_now', true);
begin
  insert into game_settings (game_id, phase) values (p_game, 'setup');
  insert into auction_state (game_id) values (p_game);
  insert into bid_steps (game_id, from_lakh, step_lakh) values (p_game, 0, 10), (p_game, 100, 25), (p_game, 400, 50);
  perform _default_teams(p_game);
  perform set_config('app.game_now', p_game::text, true);
  perform _ensure_sets();
  perform set_config('app.game_now', coalesce(before, ''), true);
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
  update auction_state set open_room = p_room, current_lot_id = null where true;
end $$;

create or replace function public.admin_set_marquee(p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = 'marquee' and l.status <> 'queued') then
    raise exception 'marquee_started';
  end if;
  delete from marquee_players where true;
  insert into marquee_players (player_id) select distinct unnest(p_players);
  perform _ensure_sets();
  return (select count(*) from marquee_players);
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
  perform 1 from auction_state for update;
  perform _backup('clear');
  update auction_state set open_room = null, current_lot_id = null where true;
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

create or replace function public.sets_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings := _settings();
  -- An auction held somewhere else has no sets to show.
  held_elsewhere boolean := _phase() = 'season' and not exists (select 1 from lots where status <> 'queued');
begin
  return jsonb_build_object('can_plan', _can_plan(), 'pool', (select count(*) from _pool('main')),
    'retained', (select count(*) from ownerships where acquired_via = 'retained' and valid_to is null), 'sets', (
    select coalesce(jsonb_agg(x.j order by x.room = 'main', x.ordinal), '[]') from (
      select a.room, a.ordinal, jsonb_build_object('id', a.id, 'room', a.room, 'name', a.name, 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', l.base_lakh, 'status', l.status, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh) order by l.ordinal)) j
      from auction_sets a join lots l on l.set_id = a.id join players pl on pl.id = l.player_id where not held_elsewhere group by a.id
      union all
      -- The marquee set is dealt when its room opens. Until then this is who will be in it.
      select 'marquee', 1, jsonb_build_object('id', 0, 'room', 'marquee', 'name', 'Marquee set', 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end, 'status', 'queued', 'sold_to', null, 'sold_lakh', null) order by pl.name))
      from _pool('marquee') i join players pl on pl.id = i
      where not exists (select 1 from auction_sets where room = 'marquee') and _phase() <> 'season' having count(*) > 0) x));
end $$;

-- Checked every hour: a player with a team must never be waiting in a set.
create or replace function public.health_check() returns jsonb
language sql volatile security definer set search_path = public as $$
  delete from team_messages where created_at <= now() - interval '30 days';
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
    'owned_in_sets', (select count(*) from lots l join ownerships o on o.game_id = l.game_id and o.player_id = l.player_id and o.valid_to is null where l.status = 'queued'),
    'overseas_over_max', (select count(*) from squad_summary where overseas_left < 0),
    -- Every purse must equal the starting purse plus its ledger.
    'purse_mismatches', (select count(*) from participants p join game_settings s on s.game_id = p.game_id
                         left join ledger l on l.participant_id = p.id
                         where p.purse_lakh <> s.starting_purse_lakh + coalesce(l.total, 0)))
$$;

grant create on schema public to game_rules;
alter function public._sync_sets() owner to game_rules;
alter function public._ensure_sets() owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._sync_sets(), public._ensure_sets() from public, anon, authenticated;

-- Games that exist already get their sets too.
do $$
declare g int;
begin
  for g in select id from games order by id loop
    perform set_config('app.game_now', g::text, true);
    perform _ensure_sets();
  end loop;
  perform set_config('app.game_now', '', true);
end $$;

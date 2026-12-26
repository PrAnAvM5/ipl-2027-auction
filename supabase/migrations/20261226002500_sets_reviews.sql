-- Auction sets the admin can make and everyone can see, 18 players after a trade, unsold players, and reviews.

-- Sets --------------------------------------------------------------------------------------------------

-- Phones ignore lots that aren't up. Making sets would send them hundreds of messages for nothing.
drop trigger broadcast_lot on public.lots;
create trigger broadcast_lot after update on public.lots for each row execute function public._broadcast_lot();

-- New sets are one short "look again" to every phone.
create trigger broadcast_sets after insert on public.auction_sets for each row when (new.ordinal = 1) execute function public._broadcast_room();

create function public._pool(p_room text) returns setof int
language sql stable set search_path = public as $$
  select id from auction_pool where p_room = 'main'
  union all
  select m.player_id from marquee_players m where p_room = 'marquee'
    and not exists (select 1 from ownerships o where o.player_id = m.player_id and o.valid_to is null)
$$;
create function public._room_started(p_room text) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = p_room and l.status <> 'queued')
$$;

-- Until its first player is up, a room's sets follow the retentions and the marquee list: whoever is taken leaves
-- his set, whoever is free again joins the smallest one. Everybody else stays where he was.
create function public._sync_sets(p_room text) returns void
language plpgsql set search_path = public as $$
declare
  s   game_settings := _settings();
  r   record;
  sid int;
begin
  if not exists (select 1 from auction_sets where room = p_room) or _room_started(p_room) then return; end if;
  delete from lots l using auction_sets x where x.id = l.set_id and x.room = p_room and l.player_id not in (select _pool(p_room));
  for r in select pl.id, pl.is_capped from _pool(p_room) i join players pl on pl.id = i
           where not exists (select 1 from lots l where l.player_id = pl.id and l.status not in ('sold', 'unsold')) order by random() loop
    select x.id into sid from auction_sets x left join lots l on l.set_id = x.id where x.room = p_room group by x.id, x.ordinal order by count(l.id), x.ordinal limit 1;
    insert into lots (set_id, ordinal, player_id, base_lakh)
    values (sid, (select coalesce(max(ordinal), 0) + 1 from lots where set_id = sid), r.id, case when r.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end);
  end loop;
end $$;
create function public._pool_changed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if _game() is not null then
    perform _sync_sets('marquee');
    perform _sync_sets('main');
  end if;
  return null;
end $$;
create trigger pool_changed after insert or update or delete on public.ownerships for each statement execute function public._pool_changed();
create trigger pool_changed after insert or update or delete on public.marquee_players for each statement execute function public._pool_changed();

-- Everyone in the room, shuffled and dealt out like cards, so the sets differ by one player at most.
create function public._deal_sets(p_room text, p_sets int) returns int
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
  n int := (select count(*) from _pool(p_room));
begin
  if n = 0 then raise exception 'no_sets'; end if;
  if p_sets is null or p_sets < 1 or p_sets > least(20, n) then raise exception 'invalid_sets'; end if;
  delete from auction_sets where room = p_room;
  insert into auction_sets (ordinal, name, room)
  select i, case when p_room = 'marquee' then 'Marquee set' else 'Set ' || i end, p_room from generate_series(1, p_sets) i;
  insert into lots (set_id, ordinal, player_id, base_lakh)
  select x.id, d.rn / p_sets + 1, d.id, case when d.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end
  from (select pl.id, pl.is_capped, row_number() over (order by random()) - 1 rn from _pool(p_room) i join players pl on pl.id = i) d
  join auction_sets x on x.room = p_room and x.ordinal = d.rn % p_sets + 1;
  return n;
end $$;

-- The main auction can be planned until its first player is up, unless it was already held.
create function public._can_plan() returns boolean
language sql stable set search_path = public as $$
  select not _room_started('main') and not (_phase() = 'season' and exists (select 1 from ownerships where acquired_via in ('auction', 'trade', 'replacement')))
$$;
create function public.admin_make_sets(p_sets int) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  n     int;
begin
  perform 1 from auction_state for update;
  if _room_started('main') then raise exception 'auction_already_started'; end if;
  if not _can_plan() then raise exception 'auction_over'; end if;
  n := _deal_sets('main', p_sets);
  return n;
end $$;

-- Every set in the order it will be played, with what happened to each player so far.
create function public.sets_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings := _settings();
begin
  return jsonb_build_object('can_plan', _can_plan(), 'pool', (select count(*) from _pool('main')), 'sets', (
    select coalesce(jsonb_agg(x.j order by x.room = 'main', x.ordinal), '[]') from (
      select a.room, a.ordinal, jsonb_build_object('id', a.id, 'room', a.room, 'name', a.name, 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', l.base_lakh, 'status', l.status, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh) order by l.ordinal)) j
      from auction_sets a join lots l on l.set_id = a.id join players pl on pl.id = l.player_id group by a.id
      union all
      -- The marquee set is dealt when its room opens. Until then this is who will be in it.
      select 'marquee', 1, jsonb_build_object('id', 0, 'room', 'marquee', 'name', 'Marquee set', 'players', jsonb_agg(jsonb_build_object(
          'id', pl.id, 'name', pl.name, 'role', pl.role, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
          'base_lakh', case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end, 'status', 'queued', 'sold_to', null, 'sold_lakh', null) order by pl.name))
      from _pool('marquee') i join players pl on pl.id = i
      where not exists (select 1 from auction_sets where room = 'marquee') and _phase() <> 'season' having count(*) > 0) x));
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
  -- Sets that are ready stay as everyone saw them. Without any, the main auction gets five.
  if p_room is not null and not _room_started(p_room) then
    perform _sync_sets(p_room);
    if not exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = p_room) then
      perform _deal_sets(p_room, case p_room when 'marquee' then 1 else least(5, greatest(1, (select count(*)::int from _pool('main')))) end);
    end if;
  end if;
  update auction_state set open_room = p_room, current_lot_id = null where true;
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
                     where r.status in ('approved', 'reversed') or r.participant_id = me.id or coalesce(me.is_admin, false) or _is_owner()),
    -- Teams with a person behind them, so the app only offers a chat or a trade where someone can answer.
    'taken', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.user_id is not null),
    -- Changes when the sets change.
    'sets', (select coalesce(max(id), 0) + count(*) from lots),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or _squad_count(p.id) > 0)))
  );
end $$;

-- Trades --------------------------------------------------------------------------------------------------

-- Asked for by the league on 26 December: nobody may end a trade with fewer than 18 players.
create or replace function public._check_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_give_lakh int, p_get_lakh int) returns void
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

-- Players ---------------------------------------------------------------------------------------------------

-- Once the auction is over, wherever it was held, everyone without a team is unsold.
create or replace function public.player_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me participants := _me();
  s  game_settings := _settings();
  over boolean := _phase() = 'season';
begin
  return (
    select jsonb_agg(jsonb_build_object(
      'id', pl.id, 'name', pl.name, 'role', pl.role, 'ipl_team', pl.ipl_team,
      'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped,
      'base_lakh', case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end,
      'status', case when o.id is not null then 'sold'
                     when l.status in ('live', 'paused') then 'live'
                     when l.status = 'unsold' or over then 'unsold'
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

-- Reviews of the app ----------------------------------------------------------------------------------------

create table public.app_reviews (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  stars      int not null check (stars between 1 and 5),
  body       text not null default '' check (char_length(body) <= 500),
  updated_at timestamptz not null default clock_timestamp()
);
alter table public.app_reviews enable row level security;
revoke all on public.app_reviews from anon, authenticated;

create function public.save_review(p_stars int, p_body text default '') returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'signed_out'; end if;
  if p_stars is null or p_stars not between 1 and 5 then raise exception 'invalid_stars'; end if;
  insert into app_reviews (user_id, stars, body) values (auth.uid(), p_stars, btrim(coalesce(p_body, '')))
  on conflict (user_id) do update set stars = excluded.stars, body = excluded.body, updated_at = clock_timestamp();
end $$;

-- Your own review. The person who runs the app sees all of them.
create function public.reviews() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'mine', (select jsonb_build_object('stars', stars, 'body', body) from app_reviews where user_id = auth.uid()),
    'all', case when _is_owner() then (select coalesce(jsonb_agg(jsonb_build_object('stars', r.stars, 'body', r.body, 'updated_at', r.updated_at, 'email', u.email) order by r.updated_at desc), '[]')
                                       from app_reviews r join auth.users u on u.id = r.user_id) end)
$$;
revoke execute on function public.save_review(int, text), public.reviews() from public, anon;
grant execute on function public.save_review(int, text), public.reviews() to authenticated;

grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('_pool', '_room_started', '_sync_sets', '_pool_changed', '_deal_sets', '_can_plan', 'admin_make_sets', 'sets_view') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('alter function %s owner to game_rules', f.sig);
    if f.name like '\_%' then execute format('revoke execute on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;

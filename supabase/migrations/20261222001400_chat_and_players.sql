-- Read models for the chat drawer and the player list.

-- The latest messages, with sales mixed in where they happened. Undone sales disappear.
create function public.chat_feed(p_limit int default 80) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(f.item order by f.at, f.item ->> 'key'), '[]')
    from (
      select x.at, x.item from (
        select m.created_at as at,
               jsonb_build_object('key', 'm' || m.id, 'id', m.id, 'participant_id', m.participant_id, 'body', m.body) as item
        from (select * from chat_messages order by id desc limit least(p_limit, 200)) m
        union all
        select e.created_at,
               jsonb_build_object('key', 's' || e.id, 'player', pl.name, 'sold_to', l.sold_to, 'sold_lakh', l.sold_lakh)
        from (select distinct on (lot_id) * from auction_events
              where undone_at is null and (kind like '%\_sold' or kind like '%\_unsold')
              order by lot_id, id desc) e
        join lots l on l.id = e.lot_id and l.status in ('sold', 'unsold')
        join players pl on pl.id = l.player_id
      ) x order by x.at desc limit least(p_limit, 200)
    ) f
  );
end $$;

-- Every player in the league and where he stands now.
create function public.player_list() returns jsonb
language plpgsql stable security definer set search_path = public as $$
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
                     when pl.is_marquee then 'marquee'
                     else 'upcoming' end,
      'set', case when l.status = 'queued' then st.name end,
      'owner_id', o.participant_id, 'price_lakh', o.price_lakh, 'via', o.acquired_via) order by pl.name)
    from players pl
    left join ownerships o on o.player_id = pl.id and o.valid_to is null
    left join lateral (select * from lots x where x.player_id = pl.id order by x.id desc limit 1) l on true
    left join auction_sets st on st.id = l.set_id
  );
end $$;

revoke execute on function public.chat_feed(int), public.player_list() from public, anon;
grant execute on function public.chat_feed(int), public.player_list() to authenticated;

create or replace function public.room_state() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me  participants := _me();
  cur int := (select current_lot_id from auction_state);
begin
  return jsonb_build_object(
    'server_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', (select phase from game_settings),
    'limits', (select jsonb_build_object('min_squad', min_squad, 'max_squad', max_squad, 'max_overseas', max_overseas)
               from game_settings),
    'lot', (select to_jsonb(l) from lots l where l.id = cur),
    'player', (select jsonb_build_object('id', pl.id, 'name', pl.name, 'role', pl.role, 'nationality', pl.nationality,
                                         'ipl_team', pl.ipl_team, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped)
               from lots l join players pl on pl.id = l.player_id where l.id = cur),
    'set', (select jsonb_build_object('name', s.name, 'ordinal', s.ordinal,
                                      'count', (select count(*) from auction_sets),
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
                   where l.status = 'queued' order by s.ordinal, l.ordinal limit 2) n),
    'steps', (select jsonb_agg(jsonb_build_object('from_lakh', from_lakh, 'step_lakh', step_lakh) order by from_lakh)
              from bid_steps),
    -- Lets a phone notice chat it missed while its live connection was down.
    'last_chat_id', (select coalesce(max(id), 0) from chat_messages),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select jsonb_agg(to_jsonb(ss) order by ss.franchise_code) from squad_summary ss)
  );
end $$;

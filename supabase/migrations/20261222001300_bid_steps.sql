-- League rule (2026-12-22): raises grow with the price. +0.1 Cr below 1 Cr, +0.25 Cr from 1 Cr,
-- +0.5 Cr from 4 Cr. Changing a step is a data change here; the app reads the same table.

create table public.bid_steps (
  from_lakh int primary key check (from_lakh >= 0),
  step_lakh int not null check (step_lakh > 0)
);
insert into public.bid_steps values (0, 10), (100, 25), (400, 50);

alter table public.bid_steps enable row level security;
revoke all on public.bid_steps from anon, authenticated;
grant select on public.bid_steps to authenticated;
create policy "members read" on public.bid_steps for select to authenticated
  using ((select public.is_participant()));

create or replace function public._min_next_bid(l public.lots) returns int
language sql stable set search_path = public as $$
  select case when l.current_lakh is null then l.base_lakh
              else l.current_lakh + (select step_lakh from bid_steps
                                     where from_lakh <= l.current_lakh order by from_lakh desc limit 1) end
$$;

alter table public.game_settings
  drop column increment_low_lakh, drop column increment_high_lakh, drop column increment_threshold_lakh;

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
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select jsonb_agg(to_jsonb(ss) order by ss.franchise_code) from squad_summary ss)
  );
end $$;

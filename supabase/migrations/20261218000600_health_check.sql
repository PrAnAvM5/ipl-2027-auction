-- Health and integrity check used by the scheduled monitor (and the app's
-- status page). Returns only counts, so it is safe to expose to the anon key.
create function public.health_check() returns jsonb
language sql stable security definer set search_path = public as $$
  with s as (select * from game_settings),
  ledger as (
    select participant_id, sum(delta_lakh)::int as total from purse_ledger group by participant_id
  )
  select jsonb_build_object(
    'db_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', (select phase from s),
    'participants', (select count(*) from participants),
    'lots_on_block', (select count(*) from lots
                      where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')),
    -- A running lot whose timer ended over a minute ago: nobody's screen advanced it.
    'overdue_lots', (select count(*) from lots
                     where status in ('live', 'rtm_offer', 'rtm_raise', 'rtm_decide')
                       and deadline < clock_timestamp() - interval '60 seconds'),
    'squads_over_max', (select count(*) from squad_summary, s where squad_count > s.max_squad),
    'overseas_over_max', (select count(*) from squad_summary, s where overseas_count > s.max_overseas),
    -- Every purse must equal the starting purse plus its ledger.
    'purse_mismatches', (select count(*) from participants p cross join s
                         left join ledger l on l.participant_id = p.id
                         where p.purse_lakh <> s.starting_purse_lakh + coalesce(l.total, 0))
  )
$$;

revoke execute on function public.health_check() from public;
grant execute on function public.health_check() to anon, authenticated;

-- League rule (2026-12-22): RTM is only valid for marquee players. The marquee set was settled
-- offline and is never in the live pool, so the live auction makes no RTM offers.

create or replace function public._close_bidding(l public.lots, p_kind text) returns public.lots
language plpgsql set search_path = public as $$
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
  where pl.id = l.player_id and pl.is_marquee and p.rtm_cards > 0 and p.id <> l.leader_id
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
  return _finalize(l, l.leader_id, l.current_lakh, 'auction', ev);
end $$;

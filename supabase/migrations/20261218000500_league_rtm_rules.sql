-- League RTM rules:
-- * Unused retention slots become RTM cards: cards = 6 - retentions.
-- * If the holder cannot afford the buyer's raised price, the buyer gets the
--   player immediately (no waiting for the holder's decision window).

create or replace function public.admin_record_retentions(p_participant uuid, p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin      participants := _require_admin();
  me         participants;
  pl         players;
  n_capped   int := 0;
  n_uncapped int := 0;
  price      int;
  total      int := 0;
  pid        int;
begin
  select * into me from participants where id = p_participant;
  if not found then raise exception 'participant_not_found'; end if;
  if exists (select 1 from ownerships where participant_id = p_participant
             and acquired_via = 'retained' and valid_to is null) then
    raise exception 'retentions_already_recorded';
  end if;
  if coalesce(array_length(p_players, 1), 0) > 6 then raise exception 'too_many_retentions'; end if;

  foreach pid in array coalesce(p_players, '{}') loop
    select * into pl from players where id = pid;
    if not found then raise exception 'player_not_found'; end if;
    if pl.ipl_team <> me.franchise_code then raise exception 'not_from_own_franchise'; end if;
    if pl.is_capped then
      n_capped := n_capped + 1;
      if n_capped > 5 then raise exception 'too_many_capped'; end if;
      price := (array[1800, 1400, 1100, 1800, 1400])[n_capped];
    else
      n_uncapped := n_uncapped + 1;
      if n_uncapped > 2 then raise exception 'too_many_uncapped'; end if;
      price := 400;
    end if;
    if exists (select 1 from ownerships where player_id = pid and valid_to is null) then
      raise exception 'player_already_owned';
    end if;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
    values (pid, p_participant, price, 'retained');
    perform _apply_purse(p_participant, -price, 'retention', pid);
    total := total + price;
  end loop;

  update participants set rtm_cards = 6 - (n_capped + n_uncapped) where id = p_participant;
  return total;
end $$;

-- Moves a lot from the raise stage to the holder's decision, or straight to
-- the buyer if the holder cannot afford the current price.
create function public._to_decide(l public.lots) returns public.lots
language plpgsql set search_path = public as $$
declare
  s  game_settings := _settings();
  ev bigint;
  r  lots;
begin
  if _eligibility(l.rtm_holder_id, l.player_id, l.current_lakh) is not null then
    ev := _log(l, 'rtm_unaffordable');
    return _finalize(l, l.leader_id, l.current_lakh, 'auction', ev);
  end if;
  update lots set status = 'rtm_decide', current_lakh = l.current_lakh,
                  deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into r;
  return r;
end $$;

create or replace function public.rtm_raise(p_amount_lakh int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     participants := _me();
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

create or replace function public.tick(p_lot_id int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me participants := _me();
  l  lots;
  ev bigint;
begin
  select * into l from lots where id = p_lot_id for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.deadline is null or clock_timestamp() < l.deadline then
    return _lot_json(l);
  end if;
  case l.status
    when 'live' then
      l := _close_bidding(l, 'timeout');
    when 'rtm_offer' then
      ev := _log(l, 'rtm_lapsed');
      l := _finalize(l, l.leader_id, l.current_lakh, 'auction', ev);
    when 'rtm_raise' then
      perform _log(l, 'raise_lapsed');
      l := _to_decide(l);
    when 'rtm_decide' then
      ev := _log(l, 'match_lapsed');
      l := _finalize(l, l.leader_id, l.current_lakh, 'auction', ev);
    else
      null;
  end case;
  return _lot_json(l);
end $$;

revoke execute on function public._to_decide(public.lots) from public, anon, authenticated;

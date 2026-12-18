-- Auction rules. Every state change goes through these functions, so the
-- database is the single source of truth and two bids can never race.
-- Errors are raised with a short machine-readable message (e.g. 'bid_too_low').

alter table public.participants add column email text unique;

-- Helpers ---------------------------------------------------------------------

create function public._settings() returns public.game_settings
language sql stable set search_path = public as $$
  select * from game_settings
$$;

create function public._me() returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare p participants;
begin
  select * into p from participants where user_id = auth.uid();
  if not found then
    raise exception 'not_a_participant';
  end if;
  return p;
end $$;

create function public._require_admin() returns public.participants
language plpgsql stable security definer set search_path = public as $$
declare p participants := _me();
begin
  if not p.is_admin then
    raise exception 'admin_only';
  end if;
  return p;
end $$;

create function public._squad_count(p_participant uuid) returns int
language sql stable set search_path = public as $$
  select count(*)::int from ownerships
  where participant_id = p_participant and valid_to is null
$$;

create function public._overseas_count(p_participant uuid) returns int
language sql stable set search_path = public as $$
  select count(*)::int from ownerships o join players pl on pl.id = o.player_id
  where o.participant_id = p_participant and o.valid_to is null and pl.is_overseas
$$;

create function public._min_next_bid(l public.lots) returns int
language sql stable set search_path = public as $$
  select case
    when l.current_lakh is null then l.base_lakh
    when l.current_lakh < s.increment_threshold_lakh then l.current_lakh + s.increment_low_lakh
    else l.current_lakh + s.increment_high_lakh
  end
  from game_settings s
$$;

-- Returns null if the participant may take this player at this price,
-- otherwise the reason they may not.
create function public._eligibility(p_participant uuid, p_player int, p_amount int) returns text
language plpgsql stable set search_path = public as $$
declare
  s       game_settings := _settings();
  n       int := _squad_count(p_participant);
  purse   int;
  reserve int;
begin
  if n >= s.max_squad then
    return 'squad_full';
  end if;
  if (select is_overseas from players where id = p_player)
     and _overseas_count(p_participant) >= s.max_overseas then
    return 'overseas_full';
  end if;
  select purse_lakh into purse from participants where id = p_participant;
  -- After this buy, keep enough to fill the rest of the minimum squad at the lowest base price.
  reserve := greatest(0, s.min_squad - (n + 1)) * s.base_uncapped_lakh;
  if purse - p_amount < reserve then
    return 'insufficient_purse';
  end if;
  return null;
end $$;

create function public._lot_json(l public.lots) returns jsonb
language sql stable as $$
  select to_jsonb(l) || jsonb_build_object('server_now', floor(extract(epoch from clock_timestamp()) * 1000))
$$;

create function public._log(l public.lots, p_kind text, p_payload jsonb default '{}'::jsonb) returns bigint
language sql set search_path = public as $$
  insert into auction_events (lot_id, kind, actor, before, payload)
  values (l.id, p_kind, auth.uid(), to_jsonb(l), p_payload)
  returning id
$$;

create function public._apply_purse(p_participant uuid, p_delta int, p_reason text,
                                    p_player int default null, p_event bigint default null) returns void
language sql set search_path = public as $$
  update participants set purse_lakh = purse_lakh + p_delta where id = p_participant;
  insert into purse_ledger (participant_id, delta_lakh, reason, player_id, event_id, actor)
  values (p_participant, p_delta, p_reason, p_player, p_event, auth.uid());
$$;

create function public._on_block(p_lock boolean default true) returns public.lots
language plpgsql set search_path = public as $$
declare l lots;
begin
  if p_lock then
    select * into l from lots
    where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') for update;
  else
    select * into l from lots
    where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide');
  end if;
  if not found then
    raise exception 'no_lot_on_block';
  end if;
  return l;
end $$;

create function public._finalize(l public.lots, p_buyer uuid, p_price int,
                                 p_via public.acquisition, p_event bigint) returns public.lots
language plpgsql set search_path = public as $$
declare r lots;
begin
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via, event_id)
  values (l.player_id, p_buyer, p_price, p_via, p_event);
  perform _apply_purse(p_buyer, -p_price, 'auction purchase', l.player_id, p_event);
  if p_via = 'rtm' then
    update participants set rtm_cards = rtm_cards - 1 where id = p_buyer;
  end if;
  update lots set status = 'sold', sold_to = p_buyer, sold_lakh = p_price, sold_via = p_via,
                  current_lakh = p_price, deadline = null, version = version + 1, updated_at = now()
  where id = l.id returning * into r;
  return r;
end $$;

-- Ends bidding on a live lot: unsold, RTM offer, or sold.
create function public._close_bidding(l public.lots, p_kind text) returns public.lots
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
  where pl.id = l.player_id and p.rtm_cards > 0 and p.id <> l.leader_id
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

-- Bidding --------------------------------------------------------------------

create function public.place_bid(p_lot_id int, p_amount_lakh int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     participants := _me();
  s      game_settings := _settings();
  l      lots;
  reason text;
  ev     bigint;
begin
  select * into l from lots where id = p_lot_id for update;
  if not found then raise exception 'lot_not_found'; end if;
  if l.status <> 'live' then raise exception 'lot_not_open'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if l.leader_id = me.id then raise exception 'already_leading'; end if;
  if p_amount_lakh < _min_next_bid(l) then
    raise exception 'bid_too_low' using detail = _min_next_bid(l)::text;
  end if;
  reason := _eligibility(me.id, l.player_id, p_amount_lakh);
  if reason is not null then raise exception '%', reason; end if;

  ev := _log(l, 'bid', jsonb_build_object('participant', me.id, 'amount', p_amount_lakh));
  insert into bids (lot_id, participant_id, amount_lakh, event_id)
  values (l.id, me.id, p_amount_lakh, ev);
  update lots set current_lakh = p_amount_lakh, leader_id = me.id,
                  deadline = case when s.bid_resets_timer
                                  then clock_timestamp() + make_interval(secs => timer_seconds)
                                  else deadline end,
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

-- Advances a lot whose timer has run out. Safe for any client to call:
-- it does nothing if the deadline has not passed or the lot is paused.
create function public.tick(p_lot_id int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings := _settings();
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
      update lots set status = 'rtm_decide',
                      deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                      version = version + 1, updated_at = now()
      where id = l.id returning * into l;
    when 'rtm_decide' then
      ev := _log(l, 'match_lapsed');
      l := _finalize(l, l.leader_id, l.current_lakh, 'auction', ev);
    else
      null;
  end case;
  return _lot_json(l);
end $$;

-- RTM ---------------------------------------------------------------------------

create function public.rtm_respond(p_use boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me participants := _me();
  s  game_settings := _settings();
  l  lots := _on_block();
  ev bigint;
begin
  if l.status <> 'rtm_offer' then raise exception 'no_rtm_offer'; end if;
  if l.rtm_holder_id <> me.id then raise exception 'not_rtm_holder'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if not p_use then
    ev := _log(l, 'rtm_declined');
    return _lot_json(_finalize(l, l.leader_id, l.current_lakh, 'auction', ev));
  end if;
  perform _log(l, 'rtm_claimed');
  update lots set status = 'rtm_raise',
                  deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

-- The buyer gets one chance to raise. Null or no increase means no raise.
create function public.rtm_raise(p_amount_lakh int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     participants := _me();
  s      game_settings := _settings();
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
  update lots set status = 'rtm_decide', current_lakh = l.current_lakh,
                  deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

create function public.rtm_decide(p_match boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  me     participants := _me();
  l      lots := _on_block();
  reason text;
  ev     bigint;
begin
  if l.status <> 'rtm_decide' then raise exception 'not_decide_stage'; end if;
  if l.rtm_holder_id <> me.id then raise exception 'not_rtm_holder'; end if;
  if clock_timestamp() >= l.deadline then raise exception 'time_up'; end if;
  if p_match then
    reason := _eligibility(me.id, l.player_id, l.current_lakh);
    if reason is not null then raise exception '%', reason; end if;
    ev := _log(l, 'rtm_matched');
    return _lot_json(_finalize(l, me.id, l.current_lakh, 'rtm', ev));
  end if;
  ev := _log(l, 'rtm_passed');
  return _lot_json(_finalize(l, l.leader_id, l.current_lakh, 'auction', ev));
end $$;

-- Host controls ------------------------------------------------------------------

create function public.host_start_lot(p_lot_id int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  st    auction_state;
  l     lots;
begin
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  select * into st from auction_state for update;
  if p_lot_id is null then
    select lt.* into l from lots lt join auction_sets s on s.id = lt.set_id
    where lt.status = 'queued' order by s.ordinal, lt.ordinal limit 1 for update of lt;
    if not found then raise exception 'no_queued_lots'; end if;
  else
    select * into l from lots where id = p_lot_id for update;
    if not found or l.status <> 'queued' then raise exception 'lot_not_queued'; end if;
  end if;
  perform _log(l, 'start', jsonb_build_object('prev_current_lot', st.current_lot_id));
  update lots set status = 'live', current_lakh = null, leader_id = null, rtm_holder_id = null,
                  timer_seconds = st.default_timer_seconds,
                  deadline = clock_timestamp() + make_interval(secs => st.default_timer_seconds),
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  update auction_state set current_lot_id = l.id;
  return _lot_json(l);
end $$;

create function public.host_pause() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots := _on_block();
begin
  if l.status = 'paused' then raise exception 'already_paused'; end if;
  update lots set paused_from = status, status = 'paused',
                  paused_remaining_ms = greatest(0, floor(extract(epoch from deadline - clock_timestamp()) * 1000))::int,
                  deadline = null, version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

create function public.host_resume() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots := _on_block();
begin
  if l.status <> 'paused' then raise exception 'not_paused'; end if;
  -- Never resume with less than 5 seconds on the clock.
  update lots set status = paused_from,
                  deadline = clock_timestamp() + make_interval(secs => greatest(paused_remaining_ms, 5000) / 1000.0),
                  paused_from = null, paused_remaining_ms = null,
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

-- Sets the bidding timer (10, 20, 30 or 60 s) for the current and next lots.
create function public.host_set_timer(p_seconds int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots;
begin
  if p_seconds not in (10, 20, 30, 60) then raise exception 'invalid_timer'; end if;
  update auction_state set default_timer_seconds = p_seconds;
  select * into l from lots
  where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') for update;
  if not found then
    return jsonb_build_object('default_timer_seconds', p_seconds);
  end if;
  update lots set timer_seconds = p_seconds,
                  deadline = case when status = 'live'
                                  then clock_timestamp() + make_interval(secs => p_seconds) else deadline end,
                  paused_remaining_ms = case when status = 'paused' and paused_from = 'live'
                                             then p_seconds * 1000 else paused_remaining_ms end,
                  version = version + 1, updated_at = now()
  where id = l.id returning * into l;
  return _lot_json(l);
end $$;

-- "Sold!" — the host ends bidding now instead of waiting for the timer.
create function public.host_hammer() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots := _on_block();
begin
  if l.status <> 'live' then raise exception 'not_live'; end if;
  return _lot_json(_close_bidding(l, 'hammer'));
end $$;

-- Undo ----------------------------------------------------------------------------
-- Reverts the most recent auction step (a bid, a sale, an RTM step or a lot start).
-- Call repeatedly to step further back. A lot that was running comes back paused.
create function public.admin_undo_last() returns jsonb
language plpgsql security definer set search_path = public as $$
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
    update auction_state set current_lot_id = (e.payload ->> 'prev_current_lot')::int;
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

  update auction_events set undone_at = clock_timestamp(), undone_by = auth.uid() where id = e.id;
  return _lot_json(l) || jsonb_build_object('undone_event', e.kind);
end $$;

-- Chat ----------------------------------------------------------------------------

create function public.send_chat(p_body text) returns bigint
language sql security definer set search_path = public as $$
  insert into chat_messages (participant_id, body) values ((_me()).id, btrim(p_body)) returning id
$$;

-- Found by playing thousands of random games (tests/db/anything.test.ts).

-- Empty, too long or too many messages get an answer a person can read.
create or replace function public.send_chat(p_body text, p_room text default 'main') returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _me();
  mid bigint;
begin
  if coalesce(length(btrim(p_body)), 0) not between 1 and 500 then raise exception 'invalid_message'; end if;
  if p_room is null or p_room not in ('main', 'auction') then raise exception 'invalid_room'; end if;
  if (select count(*) from chat_messages where participant_id = me.id and created_at > now() - interval '1 minute') >= 30 then raise exception 'too_fast'; end if;
  delete from chat_messages where room = 'auction' and created_at < _auction_chat_since();
  insert into chat_messages (participant_id, body, room) values (me.id, btrim(p_body), p_room) returning id into mid;
  return mid;
end $$;
create or replace function public.team_send(p_to uuid, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  mid bigint;
begin
  perform _chat_partner(me.id, p_to);
  if coalesce(length(btrim(p_body)), 0) not between 1 and 500 then raise exception 'invalid_message'; end if;
  if (select count(*) from team_messages where from_id = me.id and created_at > now() - interval '1 minute') >= 30 then raise exception 'too_fast'; end if;
  insert into team_messages (from_id, to_id, body) values (me.id, p_to, btrim(p_body)) returning id into mid;
  return mid;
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

  -- Only while the auction is on: otherwise a player would be up where nobody can see or finish it.
  if (select open_room from auction_state) is null then raise exception 'room_closed'; end if;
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
  -- He may be waiting in a later set already, brought back as unsold. He can't be in two places.
  if old.status not in ('sold', 'unsold') then delete from lots where player_id = old.player_id and id <> old.id and status = 'queued'; end if;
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

  -- The part he belongs to opens again with him, also when the auction had moved on to the main sets.
  if l.status not in ('queued', 'sold', 'unsold') then update auction_state set open_room = _room_of(l), current_lot_id = l.id where true; end if;

  update auction_events set undone_at = clock_timestamp(), undone_by = _uid() where id = e.id;
  return _lot_json(l) || jsonb_build_object('undone_event', e.kind);
end $$;

create or replace function public.admin_finish_auction() returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  up    lots;
begin
  perform 1 from auction_state for update;
  -- An open part where nobody has been up yet just closes again.
  if not _auction_begun() and (select open_room from auction_state) is null then raise exception 'nothing_auctioned'; end if;
  select * into up from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') for update;
  if found then
    -- As if he was never up: his bids don't count, and he is unsold like everyone still waiting.
    update bids set undone_at = clock_timestamp() where lot_id = up.id and undone_at is null;
    update auction_events set undone_at = clock_timestamp(), undone_by = _uid() where lot_id = up.id and undone_at is null
      and id >= (select max(id) from auction_events where lot_id = up.id and kind = 'start' and undone_at is null);
    update lots set status = 'queued', current_lakh = null, leader_id = null, rtm_holder_id = null, deadline = null,
                    paused_from = null, paused_remaining_ms = null, version = version + 1, updated_at = now() where id = up.id;
  end if;
  -- If he was the very first and nobody has bought anything, the auction simply hasn't begun.
  update auction_state set open_room = null, current_lot_id = null, finished = _auction_begun() where true;
end $$;

create or replace function public.place_bid(p_lot_id integer, p_amount_lakh integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me     participants := _player();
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
  if p_amount_lakh is null or p_amount_lakh < _min_next_bid(l) then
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

create or replace function public._deal_sets(p_room text, p_sets int) returns int
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
  up int := (select player_id from lots where status not in ('queued', 'sold', 'unsold')); -- not the one who is up right now
  n int := (select count(*) from _pool(p_room) i where i is distinct from up);
begin
  if n = 0 then raise exception 'no_sets'; end if;
  if p_sets is null or p_sets < 1 or p_sets > least(20, n) then raise exception 'invalid_sets'; end if;
  delete from auction_sets where room = p_room;
  -- Someone brought back as unsold may wait in the other part. He comes up here now, not twice.
  delete from lots where status = 'queued' and player_id in (select i from _pool(p_room) i);
  insert into auction_sets (ordinal, name, room)
  select i, case when p_room = 'marquee' then 'Marquee set' else 'Set ' || i end, p_room from generate_series(1, p_sets) i;
  insert into lots (set_id, ordinal, player_id, base_lakh)
  select x.id, d.rn / p_sets + 1, d.id, case when d.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end
  from (select pl.id, pl.is_capped, row_number() over (order by random()) - 1 rn from _pool(p_room) i join players pl on pl.id = i where i is distinct from up) d
  join auction_sets x on x.room = p_room and x.ordinal = d.rn % p_sets + 1;
  return n;
end $$;


-- Taking back a trade or a replacement brings players home. Since then the team may have gone out, or filled the place.
create function public._check_home(p_participant uuid) returns void
language plpgsql stable set search_path = public as $$
declare
  s    game_settings := _settings();
  team participants;
  all_in int;
  abroad int;
begin
  select * into team from participants where id = p_participant;
  if team.out_at is not null then raise exception 'team_out' using detail = team.franchise_code; end if;
  select count(*), count(*) filter (where pl.is_overseas) into all_in, abroad
  from ownerships o join players pl on pl.id = o.player_id where o.participant_id = p_participant and o.valid_to is null;
  if all_in > s.max_squad then raise exception 'squad_full' using detail = team.franchise_code; end if;
  if abroad > s.max_overseas then raise exception 'too_many_overseas' using detail = team.franchise_code; end if;
end $$;
grant create on schema public to game_rules;
alter function public._check_home(uuid) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._check_home(uuid) from public, anon, authenticated;
create or replace function public.admin_reverse_trade(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  t     trades := _lock_trade(p_id);
  r     record;
  o     ownerships;
begin
  if t.status not in ('accepted', 'reversed') then raise exception 'no_such_trade'; end if; -- open offers are private
  if t.status <> 'accepted' then raise exception 'already_changed'; end if;
  for r in select tp.*, pl.name from trade_players tp join players pl on pl.id = tp.player_id where tp.trade_id = t.id loop
    select * into o from ownerships where id = r.new_row for update;
    if not found or o.valid_to is not null then raise exception 'player_moved_on' using detail = r.name; end if;
    if now() < t.counts_from then
      -- Nobody has scored for the new team yet: as if it never happened.
      delete from ownerships where id = r.new_row;
      update ownerships set valid_to = null where id = r.old_row;
    else
      update ownerships set valid_to = now() where id = r.new_row;
      insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from) values (o.player_id, r.giver_id, o.price_lakh, 'trade', now());
    end if;
  end loop;
  perform _check_home(t.from_id);
  perform _check_home(t.to_id);
  for r in select p.id, p.franchise_code, p.purse_lakh, x.back from (values (t.from_id, t.from_lakh - t.to_lakh + t.diff_lakh), (t.to_id, t.to_lakh - t.from_lakh - t.diff_lakh)) x (pid, back)
           join participants p on p.id = x.pid where x.back <> 0 loop
    if r.purse_lakh + r.back < 0 then raise exception 'not_enough_money' using detail = r.franchise_code; end if;
    perform _apply_purse(r.id, r.back, 'trade ' || t.id || ' reversed');
  end loop;
  update trades set status = 'reversed', reversed_at = clock_timestamp() where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'reversed', _uid());
end $$;
create or replace function public.admin_reverse_replacement(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  r     replacements := _lock_replacement(p_id);
  o     ownerships;
begin
  if r.status <> 'approved' then raise exception 'already_changed'; end if;
  select * into o from ownerships where id = r.new_row for update;
  if not found or o.valid_to is not null then raise exception 'player_moved_on' using detail = (select name from players where id = r.in_id); end if;
  if exists (select 1 from ownerships where player_id = r.out_id and valid_to is null) then raise exception 'player_taken' using detail = (select name from players where id = r.out_id); end if;
  update ownerships set valid_to = greatest(o.valid_from, now()) where id = o.id;
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
  values (r.out_id, r.participant_id, o.price_lakh, 'replacement', greatest(o.valid_from, now()));
  perform _check_home(r.participant_id);
  update replacements set status = 'reversed', reversed_at = clock_timestamp(), reversed_by = _uid() where id = r.id;
end $$;

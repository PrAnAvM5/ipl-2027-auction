-- Supabase's API refuses any UPDATE or DELETE that has no WHERE clause, even inside a function.
-- These functions worked on plain Postgres but failed when called from the app. Only the filters
-- are new: game_settings and auction_state each have a single row whose id is true.

create or replace function public.host_start_lot(p_lot_id int default null) returns jsonb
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
  update auction_state set current_lot_id = l.id where id;
  return _lot_json(l);
end $$;

create or replace function public.host_set_timer(p_seconds int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots;
begin
  if p_seconds not in (10, 20, 30, 60) then raise exception 'invalid_timer'; end if;
  update auction_state set default_timer_seconds = p_seconds where id;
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

create or replace function public.admin_undo_last() returns jsonb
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
    update auction_state set current_lot_id = (e.payload ->> 'prev_current_lot')::int where id;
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

create or replace function public.admin_set_phase(p_phase text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update game_settings set phase = p_phase where id;
end $$;

create or replace function public.admin_build_sets(p_set_size int, p_seed text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  n     int;
  i     int := 0;
  set_id int;
  r     record;
begin
  if p_set_size < 1 then raise exception 'invalid_set_size'; end if;
  if exists (select 1 from lots where status <> 'queued') then
    raise exception 'auction_already_started';
  end if;
  delete from auction_sets where true;
  for r in
    select ap.id, ap.is_capped,
           row_number() over (order by case when p_seed is null then random()::text
                                            else md5(p_seed || ap.id::text) end) - 1 as rn
    from auction_pool ap
    order by rn
  loop
    if r.rn % p_set_size = 0 then
      i := i + 1;
      insert into auction_sets (ordinal, name) values (i, 'Set ' || i) returning id into set_id;
    end if;
    insert into lots (set_id, ordinal, player_id, base_lakh)
    values (set_id, (r.rn % p_set_size) + 1, r.id,
            case when r.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end);
  end loop;
  select count(*) into n from lots;
  return n;
end $$;

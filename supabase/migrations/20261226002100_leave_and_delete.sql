-- Leaving a game (an admin says yes first) and deleting an account.

alter table public.participants add column leave_asked_at timestamptz;

-- Someone in the middle of a bid or an RTM decision can't disappear from it.
create function public._busy_in_lot(p_participant uuid) returns boolean
language sql stable set search_path = public as $$
  select exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')
                 and p_participant in (leader_id, rtm_holder_id))
$$;

create or replace function public.admin_free_team(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  p     participants;
begin
  select * into p from participants where id = p_participant for update;
  if not found then raise exception 'participant_not_found'; end if;
  if p.is_admin and not _is_owner() then raise exception 'owner_only'; end if;
  if _busy_in_lot(p.id) then raise exception 'lot_in_progress'; end if;
  delete from join_requests where user_id = p.user_id;
  update participants set user_id = null, email = null, is_admin = false, display_name = 'Nobody yet', leave_asked_at = null where id = p.id;
end $$;

-- True asks to leave, false takes it back.
create function public.ask_to_leave(p_leave boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  update participants set leave_asked_at = case when p_leave then now() end where user_id = _uid();
  if not found then raise exception 'no_team'; end if;
end $$;

create function public.admin_decide_leave(p_participant uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  p     participants;
begin
  select * into p from participants where id = p_participant for update;
  if not found or p.leave_asked_at is null then raise exception 'already_changed'; end if;
  if p.is_admin and not _is_owner() then raise exception 'owner_only'; end if;
  if p_approve then perform admin_free_team(p.id);
  else update participants set leave_asked_at = null where id = p.id; end if;
end $$;

-- Removes the sign-in, the email and the name from every game. Squads stay with their teams, which become free.
create function public.delete_my_account(p_word text) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'signed_out'; end if;
  if upper(btrim(coalesce(p_word, ''))) <> 'DELETE' then raise exception 'wrong_word'; end if;
  if _is_owner() then raise exception 'owner_stays'; end if;
  perform 1 from participants where user_id = uid for update;
  if exists (select 1 from participants p where p.user_id = uid and _busy_in_lot(p.id)) then raise exception 'lot_in_progress'; end if;
  update participants set user_id = null, email = null, is_admin = false, display_name = 'Nobody yet', leave_asked_at = null
  where user_id = uid or lower(email) = (select lower(u.email) from auth.users u where u.id = uid);
  delete from auth.users where id = uid; -- requests to join go with it
end $$;

create or replace function public.game_header(p_game int) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'colour', g.colour, 'is_owner', _is_owner(),
    'participant_id', p.id, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner(),
    'leaving', p.leave_asked_at is not null)
  from games g left join participants p on p.game_id = g.id and p.user_id = auth.uid()
  where g.id = p_game and (p.id is not null or _is_owner())
$$;

create or replace function public.home()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  uid   uuid := auth.uid();
  nxt   matches;
  g     games;
  p     participants;
  board jsonb;
  pts   int;
  items jsonb := '[]';
begin
  if uid is null then raise exception 'signed_out'; end if;
  select * into nxt from matches where status = 'scheduled' and starts_at > now() - interval '4 hours' order by starts_at limit 1;
  for g in select * from games x where _is_owner() or exists (select 1 from participants where game_id = x.id and user_id = uid) order by x.id loop
    perform set_config('app.game_now', g.id::text, true);
    select * into p from participants where game_id = g.id and user_id = uid;
    board := leaderboard();
    select (r ->> 'points')::int into pts from jsonb_array_elements(board -> 'rows') r where (r ->> 'participant_id')::uuid = p.id;
    items := items || jsonb_build_object(
      'id', g.id, 'name', g.name, 'colour', g.colour, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner(),
      'phase', _phase(),
      'open_room', (select open_room from auction_state where game_id = g.id),
      'teams', (select count(*) from participants x where x.game_id = g.id
                and (x.user_id is not null or exists (select 1 from ownerships o where o.participant_id = x.id and o.valid_to is null))),
      'points', pts,
      'rank', case when (board ->> 'matches_done')::int > 0 and p.id is not null then
                (select count(*) + 1 from jsonb_array_elements(board -> 'rows') r where (r ->> 'points')::int > pts) end,
      'requests', case when coalesce(p.is_admin, false) or _is_owner() then
                (select count(*) from join_requests where game_id = g.id and status = 'pending') else 0 end,
      'leaving', case when coalesce(p.is_admin, false) or _is_owner() then
                   (select count(*) from participants x where x.game_id = g.id and x.leave_asked_at is not null) else 0 end,
      'playing_next', (select coalesce(jsonb_agg(pl.name order by pl.name), '[]') from ownerships o join players pl on pl.id = o.player_id
                       where o.participant_id = p.id and o.valid_to is null and pl.ipl_team in (nxt.home, nxt.away)));
  end loop;
  perform set_config('app.game_now', '', true);
  return jsonb_build_object('is_owner', _is_owner(), 'games', items,
    'next_match', case when nxt.id is not null then
      jsonb_build_object('home', nxt.home, 'away', nxt.away, 'starts_at', nxt.starts_at, 'venue', nxt.venue) end,
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('game', x.name, 'code', j.franchise_code) order by j.id), '[]')
                from join_requests j join games x on x.id = j.game_id where j.user_id = uid and j.status = 'pending'));
end $$;

create or replace function public.admin_game()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare admin participants := _require_admin();
begin
  return (select jsonb_build_object(
    'id', g.id, 'name', g.name, 'colour', g.colour, 'invite_code', g.invite_code, 'is_owner', _is_owner(),
    'phase', _phase(), 'open_room', (select open_room from auction_state),
    'marquee', (select coalesce(jsonb_agg(player_id), '[]') from marquee_players),
    'backup', (select jsonb_build_object('reason', b.reason, 'at', b.created_at) from squad_backups b order by b.id desc limit 1),
    'rooms', (select coalesce(jsonb_object_agg(r.room, r.j), '{}') from (
                select s.room, jsonb_build_object('total', count(*), 'left', count(*) filter (where l.status = 'queued'),
                                                  'started', bool_or(l.status <> 'queued')) j
                from auction_sets s join lots l on l.set_id = s.id group by s.room) r),
    'teams', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', p.id, 'code', p.franchise_code, 'display_name', p.display_name,
                'taken', p.user_id is not null, 'is_admin', p.is_admin, 'leaving', p.leave_asked_at is not null, 'rtm_cards', p.rtm_cards,
                'players', _squad_count(p.id),
                'retained', (select count(*) from ownerships o where o.participant_id = p.id and o.acquired_via = 'retained'))
                order by p.franchise_code), '[]') from participants p),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'email', j.email, 'display_name', j.display_name,
                   'code', j.franchise_code) order by j.id), '[]') from join_requests j where j.status = 'pending'))
  from games g);
end $$;

grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in ('_busy_in_lot', 'ask_to_leave', 'admin_decide_leave') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('alter function %s owner to game_rules', f.sig);
    if f.name like '\_%' then execute format('revoke execute on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;
grant delete on public.join_requests to game_rules;
revoke execute on function public.delete_my_account(text) from public, anon;
grant execute on function public.delete_my_account(text) to authenticated;

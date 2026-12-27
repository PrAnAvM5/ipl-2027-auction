-- An admin can call off a right to match, and a game can have a practice season of its own.

-- The highest bidder keeps the player at his last bid, also when he had raised the price since. No card is used.
create function public.admin_cancel_rtm() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  l     lots := _on_block();
  ev    bigint;
begin
  if coalesce(l.paused_from, l.status)::text not like 'rtm%' then raise exception 'no_rtm'; end if;
  ev := _log(l, 'rtm_cancelled');
  update lots set paused_from = null, paused_remaining_ms = null where id = l.id;
  return _lot_json(_finalize(l, l.leader_id,
    coalesce((select amount_lakh from bids where lot_id = l.id and undone_at is null order by id desc limit 1), l.current_lakh), _via(l), ev));
end $$;

-- Matches without a game are the real IPL, shared by all games. A practice game sees only its own matches, and no
-- other game sees those. Practice matches have no match_no, so loading fixtures never touches them.
alter table public.games add column own_matches boolean not null default false;
alter table public.matches add column game_id int references public.games (id) on delete cascade,
  add constraint practice_has_no_number check (game_id is null or (match_no is null and cricsheet_id is not null));
create function public._matches_of() returns int
language sql stable security definer set search_path = public as $$ select id from games where id = _game() and own_matches $$;
drop policy "shared by all games" on public.matches;
create policy "the IPL, or a practice season" on public.matches to game_rules
  using (game_id is not distinct from (select public._matches_of())) with check (game_id is not distinct from (select public._matches_of()));

-- The next match on the home page is a real one.
CREATE OR REPLACE FUNCTION public.home()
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
  select * into nxt from matches where game_id is null and status = 'scheduled' and starts_at > now() - interval '4 hours' order by starts_at limit 1;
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
      'rank', case when (board ->> 'matches_done')::int > 0 and p.id is not null and p.out_at is null then
                (select count(*) + 1 from jsonb_array_elements(board -> 'rows') r where (r ->> 'points')::int > pts and not (r ->> 'out')::boolean) end,
      'requests', case when coalesce(p.is_admin, false) or _is_owner() then
                (select count(*) from join_requests where game_id = g.id and status = 'pending') else 0 end,
      'leaving', case when coalesce(p.is_admin, false) or _is_owner() then
                   (select count(*) from participants x where x.game_id = g.id and x.leave_asked_at is not null) else 0 end,
      'playing_next', (select coalesce(jsonb_agg(pl.name order by pl.name), '[]') from ownerships o join players pl on pl.id = o.player_id
                       where o.participant_id = p.id and o.valid_from <= nxt.starts_at and (o.valid_to is null or o.valid_to > nxt.starts_at)
                         and pl.ipl_team in (nxt.home, nxt.away)));
  end loop;
  perform set_config('app.game_now', '', true);
  return jsonb_build_object('is_owner', _is_owner(), 'games', items,
    'next_match', case when nxt.id is not null then
      jsonb_build_object('home', nxt.home, 'away', nxt.away, 'starts_at', nxt.starts_at, 'venue', nxt.venue) end,
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('game', x.name, 'code', j.franchise_code) order by j.id), '[]')
                from join_requests j join games x on x.id = j.game_id where j.user_id = uid and j.status = 'pending'));
end $$;

grant create on schema public to game_rules;
alter function public.admin_cancel_rtm() owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public.admin_cancel_rtm() from public, anon;
grant execute on function public.admin_cancel_rtm() to authenticated;
revoke execute on function public._matches_of() from public, anon, authenticated;
grant execute on function public._matches_of() to game_rules;

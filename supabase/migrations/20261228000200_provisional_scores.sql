-- Points on match night, from a scorecard without dot balls. Who wins when there are several figures for a player:
--   1. Dream11's own figure, entered by an admin (point_corrections)
--   2. Cricsheet, ball by ball
--   3. the scorecard, shown as provisional
alter table public.matches add column provisional boolean not null default false;

-- Cricsheet replaces whatever is there.
CREATE OR REPLACE FUNCTION public._import_matches(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  r   jsonb;
  mid int;
  day date;
  a text; b text;
  n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    day := (r ->> 'date')::date;
    a := r -> 'teams' ->> 0;
    b := r -> 'teams' ->> 1;
    select id into mid from matches where cricsheet_id = r ->> 'cricsheet_id';
    if mid is null then
      -- The same two teams, nearest to that day; within a week, so a rescheduled match is still found.
      select id into mid from matches
      where cricsheet_id is null and least(home, away) = least(a, b) and greatest(home, away) = greatest(a, b)
        and abs((starts_at at time zone 'Asia/Kolkata')::date - day) <= 7
      order by abs((starts_at at time zone 'Asia/Kolkata')::date - day), starts_at limit 1;
    end if;
    if mid is null then
      insert into matches (home, away, starts_at, stage, match_no)
      values (a, b, (day + time '19:30') at time zone 'Asia/Kolkata', r ->> 'stage',
              case when not exists (select 1 from matches where match_no = (r ->> 'match_no')::int) then (r ->> 'match_no')::int end)
      returning id into mid;
    end if;
    update matches set
      cricsheet_id = r ->> 'cricsheet_id',
      status = case when status_fixed then status when (r ->> 'abandoned')::boolean then 'abandoned' else 'done' end,
      -- Played on another day than planned: ownership goes by the real day.
      starts_at = (day + (starts_at at time zone 'Asia/Kolkata')::time) at time zone 'Asia/Kolkata',
      unlinked = coalesce(r -> 'unlinked', '[]'),
      provisional = false,
      imported_at = now()
    where id = mid;
    delete from match_points where match_id = mid;
    insert into match_points (match_id, player_id, points, breakdown)
    select mid, (x ->> 'player_id')::int, (x ->> 'points')::int, coalesce(x -> 'breakdown', '{}')
    from jsonb_array_elements(r -> 'players') x;
    n := n + 1;
  end loop;
  return n;
end $$;

-- p: [{date, starts_at, stage, teams: [code, code], players: [{player_id, points, breakdown}]}]
-- Never touches a match that has Cricsheet's points, or one an admin decided on.
create function public._import_provisional(p jsonb) returns int
language plpgsql set search_path = public as $$
declare
  r   jsonb;
  m   matches;
  day date;
  a text; b text;
  n int := 0;
begin
  for r in select * from jsonb_array_elements(p) loop
    day := (r ->> 'date')::date;
    a := r -> 'teams' ->> 0;
    b := r -> 'teams' ->> 1;
    select * into m from matches
    where game_id is null and least(home, away) = least(a, b) and greatest(home, away) = greatest(a, b)
      and abs((starts_at at time zone 'Asia/Kolkata')::date - day) <= 1
    order by abs((starts_at at time zone 'Asia/Kolkata')::date - day), starts_at limit 1 for update;
    if m.id is not null and (m.cricsheet_id is not null or m.status_fixed) then continue; end if;
    if jsonb_array_length(r -> 'players') = 0 then continue; end if;
    if m.id is null then
      insert into matches (home, away, starts_at, stage) values (a, b, (r ->> 'starts_at')::timestamptz, r ->> 'stage') returning * into m;
    end if;
    update matches set status = 'done', provisional = true, imported_at = now() where id = m.id;
    delete from match_points where match_id = m.id;
    insert into match_points (match_id, player_id, points, breakdown)
    select m.id, (x ->> 'player_id')::int, (x ->> 'points')::int, coalesce(x -> 'breakdown', '{}') from jsonb_array_elements(r -> 'players') x;
    n := n + 1;
  end loop;
  return n;
end $$;

create function public.scores_provisional(p_key text, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
begin
  perform _require_score_key(p_key);
  return _import_provisional(p);
end $$;
revoke execute on function public._import_provisional(jsonb) from public, anon, authenticated;
revoke execute on function public.scores_provisional(text, jsonb) from public, authenticated;
grant execute on function public.scores_provisional(text, jsonb) to anon;

CREATE OR REPLACE FUNCTION public.leaderboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me   participants := _me();
  last date := (select max((starts_at at time zone 'Asia/Kolkata')::date) from matches where status = 'done');
begin
  return jsonb_build_object(
    'matches_done', (select count(*) from matches where status = 'done'),
    'last_day', last,
    'provisional', (select coalesce(jsonb_agg(jsonb_build_object('match_no', match_no, 'stage', stage, 'home', home, 'away', away) order by starts_at, id), '[]')
                    from matches where status = 'done' and provisional),
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'participant_id', p.id, 'out', p.out_at is not null, 'points', coalesce(t.points, 0), 'last_day_points', coalesce(t.last_points, 0),
        'surges_left', _cards_left(p.id, 'surge'), 'kills_left', _cards_left(p.id, 'kill'))
        order by p.out_at is not null, coalesce(t.points, 0) desc, p.franchise_code), '[]')
      from participants p
      left join (select participant_id, sum(points) as points,
                        sum(points) filter (where (starts_at at time zone 'Asia/Kolkata')::date = last) as last_points
                 from _scored group by participant_id) t on t.participant_id = p.id
      where (p.user_id is not null or p.out_at is not null or _squad_count(p.id) > 0)));
end $$;

CREATE OR REPLACE FUNCTION public.match_list()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'match_no', m.match_no, 'stage', m.stage, 'home', m.home, 'away', m.away,
      'starts_at', m.starts_at, 'venue', m.venue, 'status', m.status, 'provisional', m.status = 'done' and m.provisional, 'locked', _power_locked(m),
      'unlinked', case when _is_owner() then m.unlinked else '[]' end,
      'cards', (select coalesce(jsonb_agg(jsonb_build_object('participant_id', c.participant_id, 'kind', c.kind, 'target', pl.name)
                                          order by c.id), '[]')
                from power_cards c left join players pl on pl.id = c.target_player_id where c.match_id = m.id),
      'totals', (select coalesce(jsonb_object_agg(x.participant_id, x.points), '{}')
                 from (select participant_id, sum(points) points from _scored
                       where match_id = m.id and participant_id is not null group by participant_id) x))
      order by m.starts_at, m.id), '[]')
    from matches m);
end $$;

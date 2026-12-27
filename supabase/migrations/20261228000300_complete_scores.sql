-- Points count as final only when nobody is missing. This finds who is, for everyone to see, and keeps a log for the admin.

alter table public.matches
  add column headcount jsonb,                          -- {"RCB": 12, "GT": 12}: how many took part, in Cricsheet's file
  add column on_card   int[] not null default '{}',    -- our players on the scorecard of match night
  add column absent    int[] not null default '{}';    -- the owner checked: these didn't play after all

create table public.score_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default clock_timestamp(),
  match_id   int references public.matches (id) on delete cascade,
  source     text not null check (source in ('cricsheet', 'scorecard', 'admin')),
  problem    boolean not null default false,
  body       text not null check (char_length(body) <= 2000)
);
create index score_log_by_match on public.score_log (match_id);
-- When each job last tried, and when it last worked.
create table public.score_runs (
  source   text primary key check (source in ('cricsheet', 'scorecard')),
  tried_at timestamptz not null,
  ok_at    timestamptz,
  note     text
);
alter table public.score_log  enable row level security;
alter table public.score_runs enable row level security;
revoke all on public.score_log, public.score_runs from anon, authenticated;

create function public._match_late(m public.matches) returns boolean
language sql stable set search_path = public as $$
  select (m.status = 'scheduled' and m.starts_at < now() - interval '12 hours') or (m.status = 'done' and m.provisional and m.starts_at < now() - interval '5 days')
$$;

-- Owned players who very likely played but have no points in a finished match:
--   name  the file has an unknown player who looks like him
--   card  he was on the scorecard of match night
--   team  the file has fewer than eleven players of his IPL team
create function public._match_gaps() returns table (match_id int, match_no int, stage text, home text, away text, participant_id uuid, player_id int, player text, why text)
language sql stable set search_path = public as $$
  with f as materialized (select m.* from matches m where m.status = 'done' and not m.provisional
                          and (m.on_card <> '{}' or m.unlinked <> '[]' or exists (select 1 from jsonb_each_text(m.headcount) h where h.value::int < 11))),
  suspects as (
    select f.id, x::int as pid, 1 as rank, 'name' as why from f, jsonb_array_elements(f.unlinked) u, jsonb_array_elements_text(coalesce(u -> 'maybe', '[]')) x
    union all select f.id, x, 2, 'card' from f, unnest(f.on_card) x
    union all select f.id, pl.id, 3, 'team' from f, jsonb_each_text(f.headcount) h, players pl where h.value::int < 11 and pl.ipl_team = h.key)
  select distinct on (f.id, s.pid) f.id, f.match_no, f.stage, f.home, f.away, o.participant_id, pl.id, pl.name, s.why
  from suspects s join f on f.id = s.id join players pl on pl.id = s.pid
  join ownerships o on o.player_id = s.pid and o.valid_from <= f.starts_at and (o.valid_to is null or o.valid_to > f.starts_at)
  where s.pid <> all (f.absent)
    and not exists (select 1 from match_points mp where mp.match_id = f.id and mp.player_id = s.pid)
    and not exists (select 1 from point_corrections c where c.match_id = f.id and c.player_id = s.pid)
  order by f.id, s.pid, s.rank
$$;

CREATE OR REPLACE FUNCTION public._import_matches(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  r   jsonb;
  mid int;
  old matches;
  had jsonb;
  txt text;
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
    select * into old from matches where id = mid;
    had := (select coalesce(jsonb_object_agg(player_id, points), '{}') from match_points where match_id = mid);
    update matches set
      cricsheet_id = r ->> 'cricsheet_id',
      status = case when status_fixed then status when (r ->> 'abandoned')::boolean then 'abandoned' else 'done' end,
      -- Played on another day than planned: ownership goes by the real day.
      starts_at = (day + (starts_at at time zone 'Asia/Kolkata')::time) at time zone 'Asia/Kolkata',
      unlinked = coalesce(r -> 'unlinked', '[]'),
      headcount = r -> 'headcount',
      provisional = false,
      imported_at = now()
    where id = mid;
    delete from match_points where match_id = mid;
    insert into match_points (match_id, player_id, points, breakdown)
    select mid, (x ->> 'player_id')::int, (x ->> 'points')::int, coalesce(x -> 'breakdown', '{}')
    from jsonb_array_elements(r -> 'players') x;
    n := n + 1;
    -- What changed, for the admin's log. A repeat without news writes nothing.
    if old.cricsheet_id is null then
      insert into score_log (match_id, source, body) values (mid, 'cricsheet', case when (r ->> 'abandoned')::boolean then 'No result.' else
        format('Final points for %s players%s.', jsonb_array_length(r -> 'players'), case when old.provisional then ', in place of the provisional ones' else '' end) end);
    end if;
    if had <> '{}' then
      select string_agg(format('%s %s to %s', pl.name, coalesce(h.value, 'nothing'), coalesce(mp.points::text, 'nothing')), ', ' order by pl.name) into txt
      from jsonb_each_text(had) h full join (select * from match_points where match_id = mid) mp on mp.player_id = h.key::int
      join players pl on pl.id = coalesce(mp.player_id, h.key::int)
      -- Dot balls, and four points for just playing, are always missing from a scorecard. That is no news.
      where h.value::int is distinct from mp.points - case when old.provisional then coalesce((mp.breakdown ->> 'dots')::int, 0) else 0 end
        and not (old.provisional and h.value is null and mp.points <= 4 + coalesce((mp.breakdown ->> 'dots')::int, 0));
      if txt is not null then insert into score_log (match_id, source, body) values (mid, 'cricsheet', 'Changed: ' || txt || '.'); end if;
    end if;
  end loop;
  return n;
end $$;

CREATE OR REPLACE FUNCTION public._import_provisional(p jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path = public
AS $$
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
    if not m.provisional then
      insert into score_log (match_id, source, body) values (m.id, 'scorecard', format('Provisional points for %s players.', jsonb_array_length(r -> 'players')));
    end if;
    update matches set status = 'done', provisional = true, imported_at = now(),
      on_card = (select array_agg((x ->> 'player_id')::int) from jsonb_array_elements(r -> 'players') x) where id = m.id;
    delete from match_points where match_id = m.id;
    insert into match_points (match_id, player_id, points, breakdown)
    select m.id, (x ->> 'player_id')::int, (x ->> 'points')::int, coalesce(x -> 'breakdown', '{}') from jsonb_array_elements(r -> 'players') x;
    n := n + 1;
  end loop;
  return n;
end $$;

-- The jobs report here, also when they fail.
create function public._score_run(p_source text, p_ok boolean, p_note text) returns void
language plpgsql set search_path = public as $$
declare was score_runs;
begin
  select * into was from score_runs where source = p_source;
  insert into score_runs (source, tried_at, ok_at, note) values (p_source, now(), case when p_ok then now() end, left(p_note, 500))
  on conflict (source) do update set tried_at = now(), ok_at = case when p_ok then now() else score_runs.ok_at end, note = excluded.note;
  -- Only news goes into the log, not the same failure six times a day.
  if not p_ok and (was.source is null or was.note is distinct from left(p_note, 500)) then
    insert into score_log (source, problem, body) values (p_source, true, left(p_note, 500));
  end if;
  delete from score_log where at < now() - interval '1 year';
end $$;
create function public.scores_run(p_key text, p_source text, p_ok boolean, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_score_key(p_key);
  perform _score_run(p_source, p_ok, p_note);
end $$;

-- Matches are shared by all games, so only the platform owner says that somebody didn't play.
create function public.admin_not_played(p_match_id int, p_player_id int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_owner();
  update matches set absent = absent || p_player_id where id = p_match_id and p_player_id <> all (absent);
  if found then insert into score_log (match_id, source, body) select p_match_id, 'admin', name || ' did not play.' from players where id = p_player_id; end if;
end $$;

create function public.admin_score_log() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_owner();
  return jsonb_build_object(
    'runs', (select coalesce(jsonb_agg(to_jsonb(r) order by source), '[]') from score_runs r),
    'late', (select coalesce(jsonb_agg(jsonb_build_object('home', home, 'away', away, 'match_no', match_no, 'stage', stage, 'provisional', provisional) order by starts_at), '[]')
             from matches m where game_id is null and _match_late(m)),
    'log', (select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.at, 'source', l.source, 'problem', l.problem, 'body', l.body,
              'match_no', m.match_no, 'stage', m.stage, 'home', m.home, 'away', m.away) order by l.id desc), '[]')
            from (select * from score_log order by id desc limit 60) l left join matches m on m.id = l.match_id));
end $$;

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
    'gaps', (select coalesce(jsonb_agg(to_jsonb(g) order by g.match_id, g.player), '[]') from _match_gaps() g),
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
    with gaps as materialized (select * from _match_gaps())
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', m.id, 'match_no', m.match_no, 'stage', m.stage, 'home', m.home, 'away', m.away,
      'starts_at', m.starts_at, 'venue', m.venue, 'status', m.status, 'provisional', m.status = 'done' and m.provisional, 'locked', _power_locked(m),
      'gaps', (select coalesce(jsonb_agg(to_jsonb(g) order by g.player), '[]') from gaps g where g.match_id = m.id),
      -- Longer than usual: nothing at all after 12 hours, or still not final after 5 days.
      'late', _match_late(m),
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

CREATE OR REPLACE FUNCTION public.health_check()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path = public
AS $$
  delete from team_messages where created_at <= now() - interval '30 days';
  with ledger as (select participant_id, sum(delta_lakh)::int as total from purse_ledger group by participant_id)
  select jsonb_build_object(
    'db_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', (select string_agg(phase, ',' order by game_id) from game_settings),
    'participants', (select count(*) from participants),
    -- The most in any one game: each game may have one.
    'lots_on_block', (select coalesce(max(n), 0) from (select count(*) n from lots
                      where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') group by game_id) x),
    -- A running lot whose timer ended over a minute ago: nobody's screen advanced it.
    'overdue_lots', (select count(*) from lots
                     where status in ('live', 'rtm_offer', 'rtm_raise', 'rtm_decide')
                       and deadline < clock_timestamp() - interval '60 seconds'),
    'late_matches', (select count(*) from matches m where game_id is null and _match_late(m)),
    'incomplete_matches', (select count(*) from matches m where game_id is null and status = 'done' and not provisional
                           and exists (select 1 from jsonb_each_text(m.headcount) h where h.value::int < 11)),
    'squads_over_max', (select count(*) from squad_summary where slots_left < 0),
    'owned_in_sets', (select count(*) from lots l join ownerships o on o.game_id = l.game_id and o.player_id = l.player_id and o.valid_to is null where l.status = 'queued'),
    'overseas_over_max', (select count(*) from squad_summary where overseas_left < 0),
    -- Every purse must equal the starting purse plus its ledger.
    'purse_mismatches', (select count(*) from participants p join game_settings s on s.game_id = p.game_id
                         left join ledger l on l.participant_id = p.id
                         where p.purse_lakh <> s.starting_purse_lakh + coalesce(l.total, 0)))
$$;

grant create on schema public to game_rules;
alter function public._match_gaps() owner to game_rules;
alter function public._match_late(public.matches) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._match_gaps(), public._match_late(public.matches), public._score_run(text, boolean, text) from public, anon, authenticated;
grant execute on function public._match_late(public.matches) to postgres;
revoke execute on function public.scores_run(text, text, boolean, text) from public, authenticated;
grant execute on function public.scores_run(text, text, boolean, text) to anon;
revoke execute on function public.admin_not_played(int, int), public.admin_score_log() from public, anon;
grant execute on function public.admin_not_played(int, int), public.admin_score_log() to authenticated;

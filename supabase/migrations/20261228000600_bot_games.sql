-- Games that bots play, for finding bugs. Only the platform owner can start them, and only on staging: every way in
-- asks _staging(), and the live site has no test teams.

-- ---- A quick catch-up -------------------------------------------------------------------------------------------
-- Changes whenever something in the game does. A phone that missed a live message sees another pulse and reads the
-- room again. Much lighter than reading the whole room each time.
create function public.room_pulse() returns text
language sql stable security definer set search_path = public as $$
  select concat_ws('.',
    (select concat(open_room, ':', current_lot_id, ':', default_timer_seconds, ':', finished) from auction_state),
    (select max(id) from auction_events), (select max(id) from auction_events where undone_at is not null),
    (select concat(max(id), ':', count(*), ':', sum(version)) from lots),
    (select max(id) from chat_messages), (select max(id) from trade_log),
    (select concat(count(*) filter (where user_id is not null), ':', count(out_at), ':', sum(purse_lakh), ':', sum(rtm_cards)) from participants),
    (select max(id) from team_messages m where exists (select 1 from participants p where p.user_id = _uid() and p.id in (m.from_id, m.to_id))),
    (select concat(max(id), ':', count(decided_at), ':', count(reversed_at)) from replacements),
    (select concat(count(*), ':', max(id)) from ownerships where valid_to is null),
    (select concat(count(*) filter (where status <> 'scheduled'), ':', min(starts_at)) from matches))
$$;
CREATE OR REPLACE FUNCTION public.room_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me  participants := _me();
  cur int := (select current_lot_id from auction_state);
  open text := (select open_room from auction_state);
begin
  return jsonb_build_object(
    'server_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'phase', _phase(),
    'pulse', room_pulse(),
    'open_room', open,
    -- How far each room is, so the app knows which ones exist.
    'rooms', (select coalesce(jsonb_object_agg(r.room, r.j), '{}') from (
                select s.room, jsonb_build_object('total', count(*), 'left', count(*) filter (where l.status = 'queued')) j
                from auction_sets s join lots l on l.set_id = s.id group by s.room) r),
    'limits', (select jsonb_build_object('min_squad', min_squad, 'max_squad', max_squad, 'max_overseas', max_overseas)
               from game_settings),
    'lot', (select to_jsonb(l) from lots l where l.id = cur),
    'player', (select jsonb_build_object('id', pl.id, 'name', pl.name, 'role', pl.role, 'nationality', pl.nationality,
                                         'ipl_team', pl.ipl_team, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped)
               from lots l join players pl on pl.id = l.player_id where l.id = cur),
    'set', (select jsonb_build_object('name', s.name, 'ordinal', s.ordinal,
                                      'room', s.room, 'count', (select count(*) from auction_sets x where x.room = s.room),
                                      'size', (select count(*) from lots x where x.set_id = s.id))
            from lots l join auction_sets s on s.id = l.set_id where l.id = cur),
    'bids', (select coalesce(jsonb_agg(b order by b.id desc), '[]')
             from (select id, participant_id, amount_lakh from bids
                   where lot_id = cur and undone_at is null order by id desc limit 4) b),
    'next', (select coalesce(jsonb_agg(n.j order by n.so, n.lo), '[]')
             from (select s.ordinal so, l.ordinal lo,
                          jsonb_build_object('lot_id', l.id, 'name', pl.name, 'role', pl.role,
                                             'is_overseas', pl.is_overseas, 'base_lakh', l.base_lakh) j
                   from lots l join auction_sets s on s.id = l.set_id join players pl on pl.id = l.player_id
                   where l.status = 'queued' and s.room = open order by s.ordinal, l.ordinal limit 2) n),
    'steps', (select jsonb_agg(jsonb_build_object('from_lakh', from_lakh, 'step_lakh', step_lakh) order by from_lakh)
              from bid_steps),
    -- Lets a phone notice chat it missed while its live connection was down.
    'last_chat', (select jsonb_build_object('main', coalesce(max(id) filter (where room = 'main'), 0),
                                       'auction', coalesce(max(id) filter (where room = 'auction'), 0)) from chat_messages),
    -- Changes when a trade this person may see changes.
    'trades', (select coalesce(max(l.id), 0) from trade_log l join trades t on t.id = l.trade_id
               where t.status in ('accepted', 'reversed') or me.id in (t.from_id, t.to_id)),
    -- These two change when a chat or a replacement this person may see changes.
    'chats', (select coalesce(max(m.id), 0) from team_messages m where me.id in (m.from_id, m.to_id)),
    'replacements', (select coalesce(max(floor(extract(epoch from greatest(r.created_at, r.decided_at, r.reversed_at)) * 1000)), 0) from replacements r
                     where r.status in ('approved', 'reversed') or r.participant_id = me.id or coalesce(me.is_admin, false) or _is_owner())
                  -- A team that goes out moves its players as well.
                  + (select coalesce(sum(floor(extract(epoch from out_at))), 0) from participants),
    'out', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.out_at is not null),
    'first_match', _first_match(),
    'check_due', _short_check_due(),
    -- Teams with a person behind them, so the app only offers a chat or a trade where someone can answer.
    'taken', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.user_id is not null),
    -- Changes when the sets change.
    'sets', (select coalesce(max(id), 0) + count(*) from lots),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or p.out_at is not null or _squad_count(p.id) > 0)))
  );
end $$;

-- ---- Who made a game --------------------------------------------------------------------------------------------
-- Null: a person. 'test': a stress test, removed after it. 'show': the Game by bots. 'bots': started on the bots page.
-- Clean-up goes by this mark, never by a game's name.
alter table public.games add column made_by text check (made_by in ('test', 'show', 'bots')), add column bot_run int;

create function public._staging() returns boolean
language sql stable set search_path = public as $$ select exists (select 1 from auth.users where email = 'csk@ipl2027.test') $$;
update public.games set made_by = case name when 'Game by bots' then 'show' else 'test' end
where public._staging() and name in ('Game by bots', 'Finished bot game', 'Stress test');

create function public._drop_game(p_game int) returns void
language plpgsql set search_path = public as $$
begin
  delete from replacements where game_id = p_game;
  delete from trades where game_id = p_game;
  delete from power_cards where game_id = p_game;
  delete from point_corrections where game_id = p_game;
  delete from auction_sets where game_id = p_game;
  delete from chat_messages where game_id = p_game;
  delete from ownerships where game_id = p_game;
  delete from purse_ledger where game_id = p_game;
  delete from games where id = p_game; -- everything else goes with it
end $$;
CREATE OR REPLACE FUNCTION public.owner_delete_game(p_game integer, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
begin
  perform _require_owner();
  perform 1 from games where id = p_game and lower(btrim(name)) = lower(btrim(coalesce(p_name, ''))) for update;
  if not found then raise exception 'wrong_name'; end if;
  if exists (select 1 from lots where game_id = p_game and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  perform _drop_game(p_game);
end $$;
-- ---- Tables -----------------------------------------------------------------------------------------------------
create table public.bot_runs (
  id         int generated always as identity primary key,
  created_at timestamptz not null default now(),
  status     text not null default 'waiting' check (status in ('waiting', 'running', 'done', 'stopped', 'failed')),
  setup      jsonb not null,           -- everything chosen on the page, with the seed
  until      text not null check (until in ('retentions', 'marquee', 'auction', 'trades', 'season', 'all')),
  stop       boolean not null default false,
  go         boolean not null default false, -- the person has chosen whom he keeps
  beat_at    timestamptz not null default now(),
  note       text,
  facts      jsonb not null default '{}'
);
create table public.bot_log (
  id      bigint generated always as identity primary key,
  run_id  int not null references public.bot_runs (id) on delete cascade,
  game_id int,
  at      timestamptz not null default clock_timestamp(),
  level   text not null default 'info' check (level in ('info', 'ok', 'bug')),
  body    text not null
);
create index bot_log_by_run on public.bot_log (run_id, id);
-- Real seasons, one match a row: [[name, points, why], ...]. Filled on staging from scripts/bots/season-*.json.
create table public.bot_seasons (
  season int not null, no int not null, stage text, home text not null, away text not null, day date not null,
  abandoned boolean not null, players jsonb not null, primary key (season, no)
);
alter table public.bot_runs enable row level security;
alter table public.bot_log enable row level security;
alter table public.bot_seasons enable row level security;
revoke all on public.bot_runs, public.bot_log, public.bot_seasons from anon, authenticated;
alter table public.games add constraint games_bot_run_fkey foreign key (bot_run) references public.bot_runs (id) on delete set null;
CREATE OR REPLACE FUNCTION public._backup_tables()
 RETURNS SETOF text
 LANGUAGE sql
 STABLE
 SET search_path = public
AS $$
  select relname::text from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
    and relname not in ('team_messages', 'team_reads', 'score_keys', 'bot_runs', 'bot_log', 'bot_seasons') order by 1
$$;

-- ---- Helpers ----------------------------------------------------------------------------------------------------
create function public._require_bots() returns void
language plpgsql stable set search_path = public as $$
begin
  if not _is_owner() then raise exception 'owner_only'; end if;
  if not _staging() then raise exception 'staging_only'; end if;
end $$;
create function public._bot_say(p_game int, p_level text, p_body text) returns void
language sql set search_path = public as $$
  insert into bot_log (run_id, game_id, level, body) select bot_run, id, p_level, left(p_body, 1000) from games where id = p_game and bot_run is not null
$$;
create function public._is_bot(p_user uuid) returns boolean
language sql stable set search_path = public as $$ select exists (select 1 from auth.users where id = p_user and email like '%@robots.ipl2027.test') $$;

-- Does something as one team, through the same function its phone would call, with the same rules.
-- Answers {"value": ...} or {"error": "..."}.
create function public._bot_act(p_game int, p_team uuid, p_call text) returns jsonb
language plpgsql set search_path = public as $$
declare
  me     uuid := (select user_id from participants where id = p_team and game_id = p_game);
  sub    text := current_setting('request.jwt.claim.sub', true);
  claims text := current_setting('request.jwt.claims', true);
  game   text := current_setting('app.game_now', true);
  v      jsonb;
begin
  if me is null then return '{"error": "nobody_there"}'; end if;
  perform set_config('request.jwt.claim.sub', me::text, true), set_config('request.jwt.claims', jsonb_build_object('sub', me)::text, true), set_config('app.game_now', p_game::text, true);
  begin
    execute 'select to_jsonb(x) from (select ' || p_call || ' as v) x' into v;
  exception when others then
    v := jsonb_build_object('error', sqlerrm);
  end;
  perform set_config('request.jwt.claim.sub', coalesce(sub, ''), true), set_config('request.jwt.claims', coalesce(claims, ''), true), set_config('app.game_now', coalesce(game, ''), true);
  return case when v ? 'error' then v else jsonb_build_object('value', v -> 'v') end;
end $$;

-- Something that must be refused. Anything but one of the expected answers is a bug.
create function public._bot_must_refuse(p_game int, p_team uuid, p_what text, p_call text, p_answers text[]) returns boolean
language plpgsql set search_path = public as $$
declare r jsonb := _bot_act(p_game, p_team, p_call);
begin
  if r ->> 'error' = any (p_answers) then return true; end if;
  perform _bot_say(p_game, 'bug', format('%s: expected %s, but %s', p_what, array_to_string(p_answers, ' or '), coalesce('the answer was ' || (r ->> 'error'), 'it was allowed')));
  return false;
end $$;

-- ---- The checks -------------------------------------------------------------------------------------------------
-- Every sum once more, without the app's own functions. Returns what is wrong.
create function public._bot_problems(p_game int) returns setof text
language plpgsql set search_path = public as $$
declare
  s     game_settings;
  any_  uuid := (select id from participants where game_id = p_game and user_id is not null order by _is_bot(user_id) desc, franchise_code limit 1);
  board jsonb;
begin
  select * into s from game_settings where game_id = p_game;
  return query select format('%s has ₹%s lakh, but its payments add up to %s', p.franchise_code, p.purse_lakh, s.starting_purse_lakh + coalesce(l.n, 0))
    from participants p left join (select participant_id, sum(delta_lakh) n from purse_ledger where game_id = p_game group by 1) l on l.participant_id = p.id
    where p.game_id = p_game and p.purse_lakh <> s.starting_purse_lakh + coalesce(l.n, 0);
  return query select format('%s has %s players, %s of them from abroad', p.franchise_code, count(*), count(*) filter (where pl.is_overseas))
    from ownerships o join participants p on p.id = o.participant_id join players pl on pl.id = o.player_id
    where o.game_id = p_game and o.valid_to is null group by p.franchise_code
    having count(*) > s.max_squad or count(*) filter (where pl.is_overseas) > s.max_overseas;
  return query select format('%s belongs to two teams at the same time', pl.name)
    from ownerships a join ownerships b on b.game_id = a.game_id and b.player_id = a.player_id and b.id > a.id
      and tstzrange(a.valid_from, a.valid_to) && tstzrange(b.valid_from, b.valid_to)
    join players pl on pl.id = a.player_id where a.game_id = p_game;
  return query select format('%s was sold to %s for %s lakh, but no squad shows that', pl.name, p.franchise_code, l.sold_lakh)
    from lots l join players pl on pl.id = l.player_id join participants p on p.id = l.sold_to
    where l.game_id = p_game and l.status = 'sold' and p.out_at is null
      and not exists (select 1 from ownerships o where o.game_id = p_game and o.player_id = l.player_id and o.participant_id = l.sold_to and o.price_lakh = l.sold_lakh);
  return query select format('%s has a squad and waits in a set too', pl.name)
    from lots l join ownerships o on o.game_id = p_game and o.player_id = l.player_id and o.valid_to is null join players pl on pl.id = l.player_id
    where l.game_id = p_game and l.status = 'queued';
  return query select format('%s played %s of %s Power Surges and %s of %s Kill Switches', p.franchise_code,
      count(*) filter (where c.kind = 'surge'), s.surges_per_team, count(*) filter (where c.kind = 'kill'), s.kills_per_team)
    from power_cards c join matches m on m.id = c.match_id and m.status <> 'abandoned' join participants p on p.id = c.participant_id
    where c.game_id = p_game group by p.franchise_code
    having count(*) filter (where c.kind = 'surge') > s.surges_per_team or count(*) filter (where c.kind = 'kill') > s.kills_per_team;

  if not exists (select 1 from matches where game_id = p_game and status = 'done') then return; end if;
  board := _bot_act(p_game, any_, 'leaderboard()');
  if board ? 'error' then return next 'The leaderboard answers ' || (board ->> 'error'); return; end if;
  return query
    with figures as (
      select m.id match_id, m.starts_at, x.player_id, coalesce(c.points, mp.points) points
      from matches m
      cross join lateral (select player_id from match_points where match_id = m.id union select player_id from point_corrections where match_id = m.id and game_id = p_game) x
      left join match_points mp on mp.match_id = m.id and mp.player_id = x.player_id
      left join point_corrections c on c.match_id = m.id and c.game_id = p_game and c.player_id = x.player_id
      where m.game_id = p_game and m.status = 'done'),
    ours as (
      select o.participant_id, sum(case
        when exists (select 1 from power_cards k where k.game_id = p_game and k.match_id = f.match_id and k.kind = 'kill' and k.target_player_id = f.player_id) then 0
        when exists (select 1 from power_cards k where k.game_id = p_game and k.match_id = f.match_id and k.kind = 'surge' and k.participant_id = o.participant_id) then 2 * f.points
        else f.points end) points
      from figures f join ownerships o on o.game_id = p_game and o.player_id = f.player_id and tstzrange(o.valid_from, o.valid_to) @> f.starts_at group by 1)
    select format('The leaderboard gives %s %s points, but the matches add up to %s', p.franchise_code, r ->> 'points', coalesce(ours.points, 0))
    from jsonb_array_elements(board -> 'value' -> 'rows') r join participants p on p.id = (r ->> 'participant_id')::uuid left join ours on ours.participant_id = p.id
    where (r ->> 'points')::int <> coalesce(ours.points, 0);
end $$;
create function public._bot_check(p_game int, p_when text) returns int
language plpgsql set search_path = public as $$
declare r text; n int := 0;
begin
  for r in select * from _bot_problems(p_game) loop
    n := n + 1;
    -- The same mistake is told once, not after every match.
    if not exists (select 1 from bot_log where game_id = p_game and level = 'bug' and body like '%: ' || r) then perform _bot_say(p_game, 'bug', p_when || ': ' || r); end if;
  end loop;
  return n;
end $$;

-- ---- The season -------------------------------------------------------------------------------------------------
-- Moves every date in one game, as if that much time had gone by (or come back). Nobody's phone needs to hear it.
create function public._bot_jump(p_game int, p_by interval) returns void
language plpgsql set search_path = public as $$
begin
  perform set_config('app.quiet', 'on', true);
  update matches set starts_at = starts_at - p_by where game_id = p_game;
  update ownerships set valid_from = valid_from - p_by, valid_to = valid_to - p_by where game_id = p_game;
  update trades set created_at = created_at - p_by, ends_at = ends_at - p_by, answered_at = answered_at - p_by, counts_from = counts_from - p_by where game_id = p_game;
  update replacements set created_at = created_at - p_by, decided_at = decided_at - p_by, reversed_at = reversed_at - p_by where game_id = p_game;
  update power_cards set declared_at = declared_at - p_by where game_id = p_game;
  perform set_config('app.quiet', '', true);
end $$;
-- To whole half hours, so match times stay readable.
create function public._half_hours(p interval) returns interval
language sql immutable as $$ select make_interval(mins => (ceil(extract(epoch from p) / 1800) * 30)::int) $$;

create function public._bot_season(p_game int, p_season int) returns int
language plpgsql set search_path = public as $$
declare n int;
begin
  perform 1 from games where id = p_game and made_by = 'bots' for update;
  if not found then raise exception 'no_such_game'; end if;
  if (_bot_act(p_game, (select id from participants where game_id = p_game and user_id is not null limit 1), 'room_state()') -> 'value' ->> 'phase') is distinct from 'season' then raise exception 'season_not_started'; end if;
  if exists (select 1 from matches where game_id = p_game) then raise exception 'season_loaded'; end if;
  update games set own_matches = true where id = p_game;
  insert into matches (game_id, cricsheet_id, stage, home, away, starts_at)
  select p_game, format('bots-%s-%s', p_game, b.no), coalesce(b.stage, 'Match ' || b.no), b.home, b.away,
    -- The first match is the day after tomorrow. Of two on a day, one is in the afternoon.
    ((now() at time zone 'Asia/Kolkata')::date + 2 + (b.day - min(b.day) over ())
      + case when count(*) over (partition by b.day) > 1 and b.no = min(b.no) over (partition by b.day) then time '15:30' else time '19:30' end) at time zone 'Asia/Kolkata'
  from bot_seasons b where b.season = p_season order by b.no;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'no_such_season'; end if;
  perform _bot_say(p_game, 'info', format('The IPL %s season is loaded: %s matches.', p_season, n));
  return n;
end $$;

-- What a player is worth to a bot now: his price, how he has done so far, and a taste of its own.
create function public._bot_worth(p_game int, p_team uuid, p_player int) returns numeric
language sql stable set search_path = public as $$
  select greatest(30, 0.5 * coalesce((select price_lakh from ownerships where game_id = p_game and player_id = p_player and valid_to is null), 30)
      + 9 * coalesce((select avg(mp.points) from match_points mp join matches m on m.id = mp.match_id where m.game_id = p_game and mp.player_id = p_player),
        (select least(40, 6 + price_lakh / 25.0) from ownerships where game_id = p_game and player_id = p_player and valid_to is null), 6))
    * (0.75 + 0.5 * ((hashtext(p_team::text || p_player) & 1023) / 1023.0))
$$;

-- Bots answer the offers made to them, also the person's.
create function public._bots_answer(p_game int) returns int
language plpgsql set search_path = public as $$
declare
  t     record;
  yes   boolean;
  r     jsonb;
  gain  numeric;
  owed  int;
  purse int;
  n     int := 0;
begin
  for t in select x.*, a.franchise_code a, b.franchise_code b from trades x join participants a on a.id = x.from_id join participants b on b.id = x.to_id
           where x.game_id = p_game and x.status = 'open' and now() < x.ends_at and _is_bot(b.user_id) order by x.id loop
    if (select status from trades where id = t.id) <> 'open' then continue; end if; -- an earlier answer ended it
    gain := coalesce((select sum(_bot_worth(p_game, t.to_id, player_id) * case when giver_id = t.from_id then 1 else -1 end) from trade_players where trade_id = t.id), 0)
      + 0.7 * (t.from_lakh - t.to_lakh + t.diff_lakh);
    yes := gain > 40 - 120 * random() and not ((select count(*) from trade_players where trade_id = t.id and giver_id = t.to_id) > (select count(*) from trade_players where trade_id = t.id and giver_id = t.from_id)
      and (select count(*) from ownerships where participant_id = t.to_id and valid_to is null) <= 18);
    owed := t.from_lakh - t.to_lakh + t.diff_lakh;
    purse := (select purse_lakh from participants where id = t.from_id);
    r := _bot_act(p_game, t.to_id, format('trade_answer(%s, %L)', t.id, yes));
    if r ? 'error' then
      if r ->> 'error' not in ('not_enough_money', 'squad_full', 'too_many_overseas', 'player_moved_on', 'team_out', 'prices_changed') then
        perform _bot_say(p_game, 'bug', format('%s answered an offer of %s: %s', t.b, t.a, r ->> 'error'));
      end if;
      perform _bot_act(p_game, t.to_id, format('trade_answer(%s, false)', t.id));
    elsif yes then
      n := n + 1;
      if (select purse_lakh from participants where id = t.from_id) <> purse - owed then perform _bot_say(p_game, 'bug', format('After trade %s the purse of %s is not what it should be', t.id, t.a)); end if;
      perform _bot_say(p_game, 'info', format('Trade: %s gave %s to %s for %s.', t.a,
        concat_ws(' + ', (select string_agg(pl.name, ' + ' order by pl.name) from trade_players x join players pl on pl.id = x.player_id where x.trade_id = t.id and x.giver_id = t.from_id), case when t.from_lakh > 0 then '₹' || round(t.from_lakh / 100.0, 2) || ' Cr' end), t.b,
        concat_ws(' + ', (select string_agg(pl.name, ' + ' order by pl.name) from trade_players x join players pl on pl.id = x.player_id where x.trade_id = t.id and x.giver_id = t.to_id), case when t.to_lakh > 0 then '₹' || round(t.to_lakh / 100.0, 2) || ' Cr' end)));
    end if;
  end loop;
  return n;
end $$;

-- Bots offer each other trades, and the person too. Whoever is short of players buys first.
create function public._bots_offer(p_game int, p_tries int) returns void
language plpgsql set search_path = public as $$
declare
  a     participants;
  b     participants;
  mine  int;
  his   int;
  money int;
  short boolean;
  r     jsonb;
  s     game_settings;
begin
  select * into s from game_settings where game_id = p_game;
  for i in 1 .. p_tries loop
    select p.* into a from participants p where p.game_id = p_game and p.out_at is null and _is_bot(p.user_id)
      order by (select count(*) from ownerships where participant_id = p.id and valid_to is null) < s.min_squad and p.purse_lakh >= 50 desc, random() limit 1;
    select p.* into b from participants p where p.game_id = p_game and p.out_at is null and p.user_id is not null and p.id <> a.id
      order by (select count(*) from ownerships where participant_id = p.id and valid_to is null) > s.min_squad desc, random() limit 1;
    if a.id is null or b.id is null then return; end if;
    short := (select count(*) from ownerships where participant_id = a.id and valid_to is null) < s.min_squad;
    -- Whoever is short looks for someone he can pay, and leaves something for the next one.
    select o.player_id into his from ownerships o join players pl on pl.id = o.player_id where o.participant_id = b.id and o.valid_to is null
      and (not short or (not pl.is_overseas and 1.8 * _bot_worth(p_game, b.id, o.player_id) <= greatest(a.purse_lakh * 0.5, 300)))
      order by _bot_worth(p_game, a.id, o.player_id) - _bot_worth(p_game, b.id, o.player_id) + 150 * random() desc limit 1;
    select player_id into mine from ownerships where participant_id = a.id and valid_to is null order by _bot_worth(p_game, b.id, player_id) - _bot_worth(p_game, a.id, player_id) + 150 * random() desc limit 1;
    if his is null then continue; end if;
    if short or mine is null or random() < 0.3 then
      mine := null;
      money := least(a.purse_lakh, 5 * ceil(_bot_worth(p_game, b.id, his) * (1.5 + random()) / 5)::int);
      if money < 5 then continue; end if;
    else money := case when random() < 0.3 then least(a.purse_lakh, 50 * ceil(3 * random())::int) else 0 end; end if;
    r := _bot_act(p_game, a.id, format('trade_offer(%L, %L::int[], %L::int[], %s, 0)', b.id, case when mine is null then '{}' else format('{%s}', mine) end, format('{%s}', his), money));
    if r ->> 'error' not in ('not_enough_money', 'squad_full', 'too_many_overseas', 'player_moved_on', 'team_out', 'too_many_offers') then
      perform _bot_say(p_game, 'bug', format('%s offered %s a trade: %s', a.franchise_code, b.franchise_code, r ->> 'error'));
    end if;
  end loop;
  perform _bots_answer(p_game);
end $$;

-- What the bots do before a match: cards, an injury now and then, and things they are not allowed to do.
create function public._bots_before(p_game int, p_match matches, p_left int, p_mischief int) returns void
language plpgsql set search_path = public as $$
declare
  p    record;
  r    jsonb;
  who  int;
  sub  int;
  rival uuid;
  boss uuid := (select id from participants where game_id = p_game and is_admin and _is_bot(user_id) limit 1);
  done int := (select id from matches where game_id = p_game and status = 'done' order by starts_at desc limit 1);
begin
  for p in select x.*, (select count(*) from ownerships o join players pl on pl.id = o.player_id where o.participant_id = x.id and pl.ipl_team in (p_match.home, p_match.away) and tstzrange(o.valid_from, o.valid_to) @> p_match.starts_at) playing
           from participants x where x.game_id = p_game and x.out_at is null and _is_bot(x.user_id) order by random() loop
    if p.playing >= 3 and random() < least(0.6, 0.06 * (p.playing - 2) + case when p_left < 15 then 0.25 else 0 end) then
      r := _bot_act(p_game, p.id, format('declare_power(%s, %L)', p_match.id, 'surge'));
      if r ? 'error' then
        if r ->> 'error' not in ('none_left', 'already_declared') then perform _bot_say(p_game, 'bug', format('%s played a Power Surge: %s', p.franchise_code, r ->> 'error')); end if;
      else
        perform _bot_say(p_game, 'info', format('%s played a Power Surge for %s v %s.', p.franchise_code, p_match.home, p_match.away));
        perform _bot_must_refuse(p_game, p.id, 'A second Power Surge in the same match', format('declare_power(%s, %L)', p_match.id, 'surge'), array['already_declared', 'none_left']);
      end if;
    end if;
    if random() < (case when p_left < 15 then 0.12 else 0.02 end) then
      select o.player_id into who from ownerships o join players pl on pl.id = o.player_id
        where o.game_id = p_game and o.participant_id <> p.id and pl.ipl_team in (p_match.home, p_match.away) and tstzrange(o.valid_from, o.valid_to) @> p_match.starts_at
        order by _bot_worth(p_game, p.id, o.player_id) desc limit 1;
      if who is not null then
        r := _bot_act(p_game, p.id, format('declare_power(%s, %L, %s)', p_match.id, 'kill', who));
        if r ? 'error' then
          if r ->> 'error' not in ('none_left', 'already_targeted') then perform _bot_say(p_game, 'bug', format('%s used the Kill Switch: %s', p.franchise_code, r ->> 'error')); end if;
        else perform _bot_say(p_game, 'info', format('%s used the Kill Switch on %s for %s v %s.', p.franchise_code, (select name from players where id = who), p_match.home, p_match.away)); end if;
      end if;
    end if;
    if 100 * random() < p_mischief then
      case floor(random() * 7)::int
        when 0 then if done is not null then perform _bot_must_refuse(p_game, p.id, 'A card for a finished match', format('declare_power(%s, %L)', done, 'surge'), array['too_late']); end if;
        when 1 then
          select o.player_id into who from ownerships o join players pl on pl.id = o.player_id where o.participant_id = p.id and o.valid_to is null and pl.ipl_team in (p_match.home, p_match.away) and o.valid_from <= p_match.starts_at limit 1;
          if who is not null then perform _bot_must_refuse(p_game, p.id, 'The Kill Switch on an own player', format('declare_power(%s, %L, %s)', p_match.id, 'kill', who), array['own_player', 'none_left']); end if;
        when 2 then perform _bot_must_refuse(p_game, p.id, 'An empty trade', format('trade_offer(%L, %L::int[], %L::int[], 0, 0)', (select id from participants where game_id = p_game and id <> p.id and user_id is not null and out_at is null limit 1), '{}', '{}'), array['one_side_empty', 'nobody_there']);
        when 3 then
          select x.participant_id, x.player_id into rival, who from ownerships x join participants y on y.id = x.participant_id and y.user_id is not null and y.out_at is null where x.game_id = p_game and x.valid_to is null and x.participant_id <> p.id order by random() limit 1;
          if who is not null then perform _bot_must_refuse(p_game, p.id, 'More money than the purse holds', format('trade_offer(%L, %L::int[], array[%s], 999999, 0)', rival, '{}', who), array['not_enough_money']); end if;
        when 4 then if not p.is_admin then perform _bot_must_refuse(p_game, p.id, 'Someone who is no admin changes points', format('admin_correct_points(%s, 1, 100)', p_match.id), array['admin_only']); end if;
        when 5 then perform _bot_must_refuse(p_game, p.id, 'A bid after the auction', format('place_bid(%s, 5000)', (select max(id) from lots where game_id = p_game)), array['lot_not_open', 'lot_not_found', 'no_such_lot']);
        else perform _bot_must_refuse(p_game, p.id, 'A match that isn''t there', format('declare_power(%s, %L)', 2000000000, 'surge'), array['no_such_match']);
      end case;
    end if;
  end loop;

  -- Someone is injured. The bot that hosts the auction decides.
  if boss is not null and random() < 0.12 then
    select x.* into p from participants x where x.game_id = p_game and x.out_at is null and _is_bot(x.user_id) order by random() limit 1;
    select player_id into who from ownerships where participant_id = p.id and valid_to is null order by random() limit 1;
    select pl.id into sub from players pl where not pl.is_overseas and not exists (select 1 from ownerships o where o.game_id = p_game and o.player_id = pl.id and o.valid_to is null) order by random() limit 1;
    if who is not null and sub is not null then
      r := _bot_act(p_game, p.id, format('replacement_ask(%s, %s)', who, sub));
      if r ? 'error' then
        if r ->> 'error' not in ('already_asked', 'asked_first', 'player_taken', 'player_moved_on') then perform _bot_say(p_game, 'bug', format('%s asked for a replacement: %s', p.franchise_code, r ->> 'error')); end if;
      else
        r := _bot_act(p_game, boss, format('admin_decide_replacement(%s, %L)', r ->> 'value', random() < 0.8));
        if r ? 'error' then perform _bot_say(p_game, 'bug', format('The host decided about a replacement for %s: %s', p.franchise_code, r ->> 'error'));
        else perform _bot_say(p_game, 'info', format('%s: %s is injured, and %s asked to replace him.', p.franchise_code, (select name from players where id = who), (select name from players where id = sub))); end if;
      end if;
    end if;
  end if;
end $$;

-- The next match, as if its evening had come: the bots play their cards, time moves on, the points arrive through the
-- same door as Cricsheet's, and everything is added up once more.
create function public._bots_process(p_game int, p_count int) returns jsonb
language plpgsql set search_path = public as $$
declare
  setup jsonb;
  m     matches;
  b     bot_seasons;
  left_ int;
  bugs  int := 0;
  done  jsonb := '[]';
  r     jsonb;
  names text;
begin
  perform 1 from games where id = p_game and made_by = 'bots' for update;
  if not found then raise exception 'no_such_game'; end if;
  select x.setup into setup from bot_runs x join games g on g.bot_run = x.id where g.id = p_game;
  for i in 1 .. least(greatest(p_count, 1), 80) loop
    select * into m from matches where game_id = p_game and status = 'scheduled' order by starts_at, id limit 1;
    exit when not found;
    select * into b from bot_seasons where season = (setup ->> 'season')::int and no = split_part(m.cricsheet_id, '-', 3)::int;
    if not found then raise exception 'no_such_season'; end if;
    left_ := (select count(*) from matches where game_id = p_game and status = 'scheduled');
    perform setseed(((hashtext(concat(setup ->> 'seed', ':', b.no)) % 100000) / 100000.0)::float8);
    -- Nobody came by for days: the match waits, so cards can still be played.
    if m.starts_at < now() + interval '90 minutes' then
      perform _bot_jump(p_game, -_half_hours(now() + interval '20 hours' - m.starts_at));
      select * into m from matches where id = m.id;
    end if;
    perform _bots_answer(p_game);
    if random() < 0.35 then perform _bots_offer(p_game, 2); end if;
    perform _bots_before(p_game, m, left_, coalesce((setup ->> 'mischief')::int, 20));

    perform _bot_jump(p_game, _half_hours(m.starts_at - now()));
    select * into m from matches where id = m.id;
    if i = 1 or left_ > 70 then
      r := _bot_act(p_game, (select id from participants where game_id = p_game and user_id is not null and out_at is null order by _is_bot(user_id) desc limit 1), 'season_check()');
      if r ? 'error' then perform _bot_say(p_game, 'bug', 'The check at the first match: ' || (r ->> 'error'));
      elsif (r ->> 'value')::int > 0 then perform _bot_say(p_game, 'info', format('The first match started. Out with fewer than 18 players: %s.', (select string_agg(franchise_code, ', ' order by franchise_code) from participants where game_id = p_game and out_at is not null))); end if;
    end if;
    select string_agg(x ->> 0, ', ') into names from jsonb_array_elements(b.players) x where not exists (select 1 from players pl where pl.name = x ->> 0);
    if names is not null then perform _bot_say(p_game, 'bug', format('Not in the player list: %s', names)); end if;
    perform _import_matches(jsonb_build_array(jsonb_build_object('cricsheet_id', m.cricsheet_id, 'date', (m.starts_at at time zone 'Asia/Kolkata')::date, 'teams', jsonb_build_array(m.home, m.away),
      'abandoned', b.abandoned, 'stage', m.stage, 'match_no', null,
      'players', (select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'points', x -> 1, 'breakdown', x -> 2)), '[]') from jsonb_array_elements(b.players) x join players pl on pl.name = x ->> 0 where not b.abandoned))));
    if (select status from matches where id = m.id) = 'scheduled' then raise exception 'match_not_stored'; end if;
    bugs := bugs + _bot_check(p_game, format('After match %s, %s v %s', b.no, m.home, m.away));
    done := done || jsonb_build_object('id', m.id, 'no', b.no, 'home', m.home, 'away', m.away, 'abandoned', b.abandoned);
  end loop;
  if done <> '[]' then
    perform _bot_say(p_game, case when bugs > 0 then 'info' else 'ok' end, format('Processed %s%s. %s', case when jsonb_array_length(done) = 1 then 'match ' else 'matches ' end,
      concat_ws(' to ', done -> 0 ->> 'no', case when jsonb_array_length(done) > 1 then done -> -1 ->> 'no' end), case when bugs > 0 then format('%s things are wrong.', bugs) else 'Every point and purse is right.' end));
    perform realtime.send('{"changed": "matches"}', 'room', 'auction:' || p_game, true);
  end if;
  return jsonb_build_object('done', done, 'wrong', bugs, 'left', (select count(*) from matches where game_id = p_game and status = 'scheduled'));
end $$;

-- ---- What the owner's page calls --------------------------------------------------------------------------------
create function public.bots_start(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  rid  int;
  gid  int;
  n    int := (p ->> 'games')::int;
  mine text := nullif(p ->> 'me', '');
  code text[] := (select array_agg(x ->> 'code') from jsonb_array_elements(p -> 'teams') x);
  name text;
begin
  perform _require_bots();
  if n is null or n not between 1 and 4 or coalesce(cardinality(code), 0) not between 2 and 10
     or (select count(distinct c) from unnest(code) c join franchises f on f.code = c) <> cardinality(code) or (mine is not null and mine <> all (code)) then raise exception 'invalid_setup'; end if;
  if exists (select 1 from bot_runs where status in ('waiting', 'running') and beat_at > now() - interval '5 minutes') then raise exception 'already_running'; end if;
  insert into bot_runs (setup, until) values (p || jsonb_build_object('seed', coalesce((p ->> 'seed')::int, floor(random() * 1000000)::int)), p ->> 'until') returning id into rid;
  for i in 1 .. n loop
    name := format('Bots %s%s', rid, case when n > 1 then chr(64 + i) else '' end);
    insert into games (name, colour, made_by, bot_run) values (name, (array['yellow', 'blue', 'violet', 'green', 'orange'])[1 + (rid + i) % 5], 'bots', rid) returning id into gid;
    perform _new_game_rows(gid);
    delete from participants where game_id = gid and franchise_code <> all (code);
    -- The person plays in the first game; in the others a bot has his team.
    if i = 1 and mine is not null then update participants set user_id = auth.uid(), display_name = 'You' where game_id = gid and franchise_code = mine; end if;
  end loop;
  insert into bot_log (run_id, body) values (rid, format('Run %s: %s game%s, %s teams, seed %s.', rid, n, case when n > 1 then 's' else '' end, cardinality(code), (select setup ->> 'seed' from bot_runs where id = rid)));
  return rid;
end $$;
create function public.bots_play_on(p_run int, p_until text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  if exists (select 1 from bot_runs where status in ('waiting', 'running') and beat_at > now() - interval '5 minutes') then raise exception 'already_running'; end if;
  update bot_runs set status = 'waiting', until = p_until, stop = false, beat_at = now(), note = null where id = p_run;
  if not found then raise exception 'no_such_run'; end if;
end $$;
create function public.bots_note(p_run int, p_note text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  update bot_runs set status = 'failed', note = left(p_note, 300) where id = p_run and status = 'waiting';
end $$;
create function public.bots_stop(p_run int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  -- Nobody is playing any more: there is nobody to tell.
  update bot_runs set stop = true, status = case when beat_at < now() - interval '5 minutes' and status in ('waiting', 'running') then 'stopped' else status end where id = p_run;
end $$;
create function public.bots_go(p_game int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  update bot_runs set go = true where id = (select bot_run from games where id = p_game);
end $$;
create function public.bots_delete(p_run int) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  perform 1 from bot_runs where id = p_run for update;
  if not found then raise exception 'no_such_run'; end if;
  if exists (select 1 from bot_runs where id = p_run and status in ('waiting', 'running') and beat_at > now() - interval '5 minutes') then raise exception 'already_running'; end if;
  perform _drop_game(id) from games where bot_run = p_run and made_by = 'bots';
  delete from bot_runs where id = p_run;
end $$;
create function public.bots_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_bots();
  return jsonb_build_object('seasons', (select coalesce(jsonb_agg(distinct season), '[]') from bot_seasons), 'runs', (
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'created_at', r.created_at, 'setup', r.setup, 'until', r.until, 'note', r.note, 'stop', r.stop, 'facts', r.facts,
      'status', case when r.status in ('waiting', 'running') and r.beat_at < now() - interval '5 minutes' then 'lost' else r.status end,
      'bugs', (select count(*) from bot_log l where l.run_id = r.id and l.level = 'bug'), 'checks', (select count(*) from bot_log l where l.run_id = r.id and l.level = 'ok'),
      'last', (select body from bot_log l where l.run_id = r.id order by id desc limit 1),
      'games', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'done', (select count(*) from matches m where m.game_id = g.id and m.status <> 'scheduled'), 'matches', (select count(*) from matches m where m.game_id = g.id)) order by g.id), '[]') from games g where g.bot_run = r.id)) order by r.id desc), '[]')
    from bot_runs r));
end $$;
create function public.bots_log(p_run int) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_bots();
  -- Every bug, and the last 400 other lines.
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'at', x.at, 'game', x.name, 'level', x.level, 'body', x.body) order by x.id), '[]') from (
    select l.*, g.name from bot_log l left join games g on g.id = l.game_id where l.run_id = p_run
      and (l.level = 'bug' or l.id in (select id from bot_log where run_id = p_run order by id desc limit 400))) x);
end $$;
-- The bar at the top of a bot game.
create function public.bots_game(p_game int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare g games; r bot_runs; m matches;
begin
  perform _require_bots();
  select * into g from games where id = p_game and made_by = 'bots';
  if not found then return null; end if;
  select * into r from bot_runs where id = g.bot_run;
  select * into m from matches where game_id = p_game and status = 'scheduled' order by starts_at, id limit 1;
  if m.id is not null and m.starts_at < now() + interval '90 minutes' then
    perform _bot_jump(p_game, -_half_hours(now() + interval '20 hours' - m.starts_at));
    select * into m from matches where id = m.id;
  end if;
  return jsonb_build_object('run', r.id, 'status', case when r.status in ('waiting', 'running') and r.beat_at < now() - interval '5 minutes' then 'lost' else r.status end, 'until', r.until, 'go', r.go, 'stop', r.stop,
    'season', r.setup -> 'season', 'person', exists (select 1 from participants where game_id = p_game and user_id = auth.uid()),
    'bugs', (select count(*) from bot_log where run_id = r.id and level = 'bug'),
    'matches', (select count(*) from matches where game_id = p_game), 'done', (select count(*) from matches where game_id = p_game and status <> 'scheduled'),
    'next', case when m.id is not null then jsonb_build_object('id', m.id, 'stage', m.stage, 'home', m.home, 'away', m.away) end);
end $$;
create function public.bots_season(p_game int, p_season int) returns int
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  update bot_runs set setup = setup || jsonb_build_object('season', p_season) where id = (select bot_run from games where id = p_game and made_by = 'bots');
  return _bot_season(p_game, p_season);
end $$;
create function public.bots_process(p_game int, p_count int default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform _require_bots();
  return _bots_process(p_game, least(p_count, 5)); -- a few at a time, so no request takes long
end $$;
-- The bots answer your offers and make some of their own.
create function public.bots_trade(p_game int) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform _require_bots();
  if not exists (select 1 from games where id = p_game and made_by = 'bots') then raise exception 'no_such_game'; end if;
  n := _bots_answer(p_game);
  perform _bots_offer(p_game, 4);
  perform realtime.send('{"changed": "trades"}', 'room', 'auction:' || p_game, true);
  return n;
end $$;

-- ---- Pages that show it, and quiet while dates move ----------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._broadcast_squad()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare pid uuid;
begin
  if current_setting('app.quiet', true) = 'on' then return null; end if; -- only dates move, see _bot_jump
  if tg_table_name = 'participants' then
    pid := new.id;
  elsif tg_op = 'DELETE' then
    pid := old.participant_id;
  else
    pid := new.participant_id;
  end if;
  perform realtime.send(to_jsonb(ss), 'squad', 'auction:' || ss.game_id, true)
  from squad_summary ss where ss.participant_id = pid;
  return null;
end $$;
CREATE OR REPLACE FUNCTION public.game_header(p_game integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
  select jsonb_build_object('id', g.id, 'name', g.name, 'colour', g.colour, 'is_owner', _is_owner(),
    'participant_id', p.id, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner(),
    'leaving', p.leave_asked_at is not null, 'bots', g.bot_run)
  from games g left join participants p on p.game_id = g.id and p.user_id = auth.uid()
  where g.id = p_game and (p.id is not null or _is_owner())
$$;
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
      'id', g.id, 'name', g.name, 'colour', g.colour, 'bots', g.bot_run, 'team', p.franchise_code, 'is_admin', coalesce(p.is_admin, false) or _is_owner(),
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
  return jsonb_build_object('is_owner', _is_owner(), 'bots', _is_owner() and _staging(), 'games', items,
    'next_match', case when nxt.id is not null then
      jsonb_build_object('home', nxt.home, 'away', nxt.away, 'starts_at', nxt.starts_at, 'venue', nxt.venue) end,
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('game', x.name, 'code', j.franchise_code) order by j.id), '[]')
                from join_requests j join games x on x.id = j.game_id where j.user_id = uid and j.status = 'pending'));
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
                       and deadline < clock_timestamp() - interval '60 seconds'
                       and game_id not in (select id from games where made_by is not null)),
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
-- ---- Rights -------------------------------------------------------------------------------------------------------
grant create on schema public to game_rules;
alter function public.room_pulse() owner to game_rules;
revoke create on schema public from game_rules;
do $$ declare f regprocedure; begin
  for f in select oid from pg_proc where pronamespace = 'public'::regnamespace and (proname like '\_bot%' or proname like 'bots\_%' or proname in ('_staging', '_drop_game', '_is_bot', '_require_bots', '_half_hours', 'room_pulse')) loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    if f::text ~ '^(bots_|room_pulse)' then execute format('grant execute on function %s to authenticated', f); end if;
  end loop;
end $$;

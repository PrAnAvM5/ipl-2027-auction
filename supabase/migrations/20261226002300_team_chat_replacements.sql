-- Chat between two teams, and replacements for injured players.

-- Team chat ---------------------------------------------------------------------------------------

create table public.team_messages (
  id         bigint generated always as identity primary key,
  game_id    int  not null default public._game() references public.games (id) on delete cascade,
  from_id    uuid not null,
  to_id      uuid not null,
  body       text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default clock_timestamp(),
  check (from_id <> to_id),
  foreign key (game_id, from_id) references public.participants (game_id, id) on delete cascade,
  foreign key (game_id, to_id)   references public.participants (game_id, id) on delete cascade
);
create index team_messages_to on public.team_messages (to_id, from_id, id);
create index team_messages_from on public.team_messages (from_id, to_id, id);

-- How far a team has read each of its chats, so every phone of that person agrees.
create table public.team_reads (
  game_id        int    not null default public._game(),
  participant_id uuid   not null,
  with_id        uuid   not null,
  read_to        bigint not null,
  primary key (participant_id, with_id),
  foreign key (game_id, participant_id) references public.participants (game_id, id) on delete cascade,
  foreign key (game_id, with_id)        references public.participants (game_id, id) on delete cascade
);

-- Injury replacements -------------------------------------------------------------------------------

create table public.replacements (
  id             int generated always as identity primary key,
  game_id        int  not null default public._game() references public.games (id) on delete cascade,
  participant_id uuid not null,
  out_id         int  not null references public.players (id),
  in_id          int  not null references public.players (id),
  status         text not null default 'open' check (status in ('open', 'approved', 'declined', 'withdrawn', 'reversed')),
  created_at     timestamptz not null default clock_timestamp(),
  decided_at     timestamptz,
  decided_by     uuid,              -- the signed-in admin
  reversed_at    timestamptz,
  reversed_by    uuid,
  new_row        bigint,
  check (out_id <> in_id),
  foreign key (game_id, participant_id) references public.participants (game_id, id)
);
-- The rulebook: if two teams want the same player, the first request wins.
create unique index one_request_per_new_player on public.replacements (game_id, in_id) where status = 'open';
create unique index one_request_per_injured_player on public.replacements (game_id, out_id) where status = 'open';

do $$
declare t text;
begin
  foreach t in array array['team_messages', 'team_reads', 'replacements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to game_rules', t);
    execute format('create policy "one game at a time" on public.%I to game_rules
                    using (game_id = (select public._game())) with check (game_id = (select public._game()))', t);
  end loop;
end $$;
grant usage on sequence public.team_messages_id_seq, public.replacements_id_seq to game_rules;

create trigger broadcast_replacement after insert or update on public.replacements
  for each row execute function public._broadcast_room();

-- Both teams have a channel of their own. It only says "look again"; the words are read through team_chat().
create or replace function public._may_listen(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from participants where user_id = auth.uid() and p_topic in ('auction:' || game_id, 'team:' || id))
      or (_is_owner() and p_topic like 'auction:%')
$$;
create function public._broadcast_team() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send('{}'::jsonb, 'chat', 'team:' || new.to_id, true);
  perform realtime.send('{}'::jsonb, 'chat', 'team:' || new.from_id, true);
  return null;
end $$;
create trigger broadcast_team after insert on public.team_messages
  for each row execute function public._broadcast_team();

-- A chat belongs to two people. When one of them gives up the team, the next owner must not find it.
create function public._forget_chats() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from team_messages where game_id = new.game_id and new.id in (from_id, to_id);
  delete from team_reads where game_id = new.game_id and new.id in (participant_id, with_id);
  update replacements set status = 'withdrawn', decided_at = clock_timestamp() where game_id = new.game_id and participant_id = new.id and status = 'open';
  return null;
end $$;
create trigger forget_chats after update of user_id on public.participants
  for each row when (old.user_id is not null and old.user_id is distinct from new.user_id) execute function public._forget_chats();

create function public._chat_partner(p_me uuid, p_with uuid) returns void
language plpgsql stable set search_path = public as $$
begin
  if p_with = p_me then raise exception 'own_team'; end if;
  if not exists (select 1 from participants where id = p_with and user_id is not null) then raise exception 'nobody_there'; end if;
end $$;

create function public.team_send(p_to uuid, p_body text) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  mid bigint;
begin
  perform _chat_partner(me.id, p_to);
  if (select count(*) from team_messages where from_id = me.id and created_at > now() - interval '1 minute') >= 30 then raise exception 'too_fast'; end if;
  insert into team_messages (from_id, to_id, body) values (me.id, p_to, btrim(p_body)) returning id into mid;
  return mid;
end $$;

-- One chat, oldest first.
create function public.team_chat(p_with uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _player();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('key', 'm' || m.id, 'id', m.id, 'participant_id', m.from_id, 'body', m.body, 'created_at', m.created_at) order by m.id), '[]')
          from (select * from team_messages where created_at > now() - interval '30 days'
                  and ((from_id = me.id and to_id = p_with) or (from_id = p_with and to_id = me.id)) order by id desc limit 200) m);
end $$;

create function public.team_read(p_with uuid, p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
declare me participants := _player();
begin
  insert into team_reads (participant_id, with_id, read_to) values (me.id, p_with, p_id)
  on conflict (participant_id, with_id) do update set read_to = greatest(team_reads.read_to, excluded.read_to);
end $$;

-- Every chat this team has, newest first, with what it hasn't read. Phones ask this whenever someone opens
-- the game, so this is also where messages older than 30 days are deleted.
create function public.team_chats() returns jsonb
language plpgsql security definer set search_path = public as $$
declare me participants := _me();
begin
  delete from team_messages where created_at <= now() - interval '30 days';
  if me.id is null then return '[]'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('with_id', c.other, 'last_at', c.last_at, 'unread', c.unread) order by c.last_at desc), '[]')
          from (select x.other, max(x.created_at) last_at,
                       count(*) filter (where x.from_id <> me.id and x.id > coalesce((select read_to from team_reads r where r.participant_id = me.id and r.with_id = x.other), 0)) unread
                from (select m.*, case when m.from_id = me.id then m.to_id else m.from_id end other from team_messages m where me.id in (m.from_id, m.to_id)) x
                group by x.other) c);
end $$;

-- Replacing an injured player: the team asks, an admin checks the injury -----------------------------

create function public._check_replacement(p_team uuid, p_out int, p_in int) returns void
language plpgsql stable set search_path = public as $$
declare
  new_one players;
  old_one players;
begin
  if _phase() <> 'season' then raise exception 'trades_closed'; end if;
  select * into old_one from players where id = p_out;
  select * into new_one from players where id = p_in;
  if old_one.id is null or new_one.id is null then raise exception 'invalid_trade'; end if;
  if not exists (select 1 from ownerships where player_id = p_out and participant_id = p_team and valid_to is null) then
    raise exception 'player_moved_on' using detail = old_one.name;
  end if;
  if exists (select 1 from ownerships where player_id = p_in and valid_to is null) then raise exception 'player_taken' using detail = new_one.name; end if;
  if new_one.is_overseas and not old_one.is_overseas
     and (select overseas_left from squad_summary where participant_id = p_team) <= 0 then raise exception 'too_many_overseas'; end if;
end $$;

create function public.replacement_ask(p_out int, p_in int) returns int
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  rid int;
begin
  perform 1 from participants where id = me.id for update;
  perform _check_replacement(me.id, p_out, p_in);
  if exists (select 1 from replacements where status = 'open' and out_id = p_out) then raise exception 'already_asked'; end if;
  begin
    insert into replacements (participant_id, out_id, in_id) values (me.id, p_out, p_in) returning id into rid;
  exception when unique_violation then raise exception 'asked_first'; end;
  return rid;
end $$;

create function public._lock_replacement(p_id int) returns public.replacements
language plpgsql set search_path = public as $$
declare r replacements;
begin
  select * into r from replacements where id = p_id;
  if not found then raise exception 'no_such_trade'; end if;
  perform 1 from participants where id = r.participant_id for update;
  select * into r from replacements where id = p_id for update;
  return r;
end $$;

create function public.replacement_withdraw(p_id int) returns void
language plpgsql security definer set search_path = public as $$
declare
  me participants := _player();
  r  replacements := _lock_replacement(p_id);
begin
  if r.participant_id <> me.id then raise exception 'no_such_trade'; end if;
  if r.status <> 'open' then raise exception 'already_changed'; end if;
  update replacements set status = 'withdrawn', decided_at = clock_timestamp() where id = r.id;
end $$;

-- The new player costs what the old one did, so no money moves. He scores from the next match on.
create function public.admin_decide_replacement(p_id int, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  r     replacements := _lock_replacement(p_id);
  o     ownerships;
  nid   bigint;
  t     record;
begin
  if r.status <> 'open' then raise exception 'already_changed'; end if;
  if not coalesce(p_approve, false) then
    update replacements set status = 'declined', decided_at = clock_timestamp(), decided_by = _uid() where id = r.id;
    return;
  end if;
  perform _check_replacement(r.participant_id, r.out_id, r.in_id);
  select * into o from ownerships where player_id = r.out_id and valid_to is null for update;
  update ownerships set valid_to = greatest(o.valid_from, now()) where id = o.id;
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
  values (r.in_id, r.participant_id, o.price_lakh, 'replacement', greatest(o.valid_from, now())) returning id into nid;
  update replacements set status = 'approved', decided_at = clock_timestamp(), decided_by = _uid(), new_row = nid where id = r.id;
  for t in update trades x set status = 'ended', answered_at = clock_timestamp()
           where x.status = 'open' and exists (select 1 from trade_players tp where tp.trade_id = x.id and tp.player_id = r.out_id) returning x.id loop
    insert into trade_log (trade_id, what) values (t.id, 'ended');
  end loop;
end $$;

-- For a mistake: the injured player comes back. Points already earned stay.
create function public.admin_reverse_replacement(p_id int) returns void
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
  update replacements set status = 'reversed', reversed_at = clock_timestamp(), reversed_by = _uid() where id = r.id;
end $$;

-- Open requests go to the team and the admins, decisions to everyone.
create function public.replacements_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  me    participants := _me();
  admin boolean := coalesce(me.is_admin, false) or _is_owner();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'participant_id', r.participant_id, 'status', r.status,
            'out', po.name, 'in', pi.name, 'created_at', r.created_at, 'decided_at', r.decided_at, 'reversed_at', r.reversed_at)
            order by coalesce(r.decided_at, r.created_at) desc, r.id desc), '[]')
          from replacements r join players po on po.id = r.out_id join players pi on pi.id = r.in_id
          where r.status in ('approved', 'reversed') or (r.status = 'open' and admin)
             or (r.participant_id = me.id and coalesce(r.decided_at, now()) > now() - interval '14 days'));
end $$;

create or replace function public.room_state()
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
                     where r.status in ('approved', 'reversed') or r.participant_id = me.id or coalesce(me.is_admin, false) or _is_owner()),
    -- Teams with a person behind them, so the app only offers a chat or a trade where someone can answer.
    'taken', (select coalesce(jsonb_agg(p.id), '[]') from participants p where p.user_id is not null),
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or _squad_count(p.id) > 0)))
  );
end $$;

grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('_chat_partner', 'team_send', 'team_chat', 'team_read', 'team_chats', '_check_replacement', '_lock_replacement',
                               'replacement_ask', 'replacement_withdraw', 'admin_decide_replacement', 'admin_reverse_replacement', 'replacements_view') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('alter function %s owner to game_rules', f.sig);
    if f.name like '\_%' then execute format('revoke execute on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;
revoke execute on function public._broadcast_team(), public._forget_chats() from public, anon, authenticated;

-- The hourly health check also clears old messages, so 30 days holds even when nobody opens the game.
create or replace function public.health_check() returns jsonb
language sql volatile security definer set search_path = public as $$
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
    'squads_over_max', (select count(*) from squad_summary where slots_left < 0),
    'overseas_over_max', (select count(*) from squad_summary where overseas_left < 0),
    -- Every purse must equal the starting purse plus its ledger.
    'purse_mismatches', (select count(*) from participants p join game_settings s on s.game_id = p.game_id
                         left join ledger l on l.participant_id = p.id
                         where p.purse_lakh <> s.starting_purse_lakh + coalesce(l.total, 0)))
$$;

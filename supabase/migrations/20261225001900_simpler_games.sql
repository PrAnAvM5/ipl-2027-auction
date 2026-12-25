-- Less to set up: new games come with every team, the marquee list and a rulebook; retentions can be
-- changed; squads load from one file; an auction can be cleared, with a way back.

-- Games are ready when they are made ------------------------------------------------------------

create function public._default_rulebook() returns text language sql immutable set search_path = public as $$ select $rules$## The game
- Each person runs one IPL franchise for the whole season.
- The winner is the team with the most Dream11 points after the IPL final.

## Money and squads
- Every team starts with ₹120 Cr.
- A squad is 18 to 25 players, with at most 8 overseas.
- You can spend everything. Nothing is held back for the 18-player minimum.
- Base price: ₹2 Cr for capped players and ₹0.3 Cr for uncapped players.

## Retentions
- A team can keep up to 6 players from its own IPL franchise: at most 5 capped and 2 uncapped.
- Capped players cost ₹18, 14, 11, 18 and 14 Cr, in that order.
- Uncapped players cost ₹4 Cr each.
- Once confirmed, retentions can't change.

## Auctions
- The marquee auction and the main auction are separate.
- Bids go up by ₹0.1 Cr below ₹1 Cr, by ₹0.25 Cr from ₹1 Cr and by ₹0.5 Cr from ₹4 Cr. You can also type any higher amount.
- Unsold players can come back in an accelerated round.

## Right to match (RTM)
- RTM exists only in the marquee auction. You get one card for every retention spot you didn't use.
- When a player from your franchise is sold, you have 20 seconds to use RTM.
- The buyer may then raise the price once, or keep it.
- You can match that final price and take the player, or let him go.

## Scoring
- Points follow Dream11's player points exactly, including bonuses and deductions. Negative points count.
- There is no captain or vice-captain.
- Dream11's final corrections count.
- Points go to the team that owns the player when the match is played.

## Power Surge
- Every team has 5 for the season.
- It doubles the points of all your players in one match, negative points too.
- Play it at least one hour before the match. It can't be cancelled.

## Kill Switch
- Every team has 1 for the season.
- It makes one rival player's points zero in one match, even if a Power Surge covers him.
- Play it at least one hour before the match. It can't be cancelled, and it is used up even if he doesn't play.
- Only one Kill Switch can hit the same player in the same match. The first one counts.

## Abandoned matches
- If a match is officially abandoned, its Power Surges and Kill Switches are given back.
- A delayed or shortened match doesn't count as abandoned.

## Trades
- Player-for-player trades are allowed until the Mini Auction. Both teams must agree.
- Report a trade by Sunday 11:59 PM. It counts from Monday, so Sunday's matches still belong to the old team.
- Players are worth what they were bought or retained for. The difference moves between the two purses.
- Trades for money and releases are allowed only in the window before the Mini Auction. A release refunds the original price.

## Mini Auction
- It takes place about halfway through the season.
- No points count for anyone on that calendar day. The new squads count from the next day.
- Money left over after the Mini Auction expires.

## Injury replacements
- A replacement is allowed only when a player is officially out for the whole IPL season.
- The new player costs the same as the one he replaces. If two teams want the same player, the first request wins.
$rules$ $$;

create or replace function public.rulebook() returns text
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select coalesce(nullif(rulebook, ''), _default_rulebook()) from games);
end $$;

-- All ten teams. The ones nobody takes stay out of sight in the game.
create function public._default_teams(p_game int) returns void language sql set search_path = public as $$
  insert into participants (game_id, franchise_code, display_name, purse_lakh, rtm_cards)
  select p_game, f.code, 'Nobody yet', s.starting_purse_lakh, 6
  from franchises f join game_settings s on s.game_id = p_game
  on conflict (game_id, franchise_code) do nothing;
  insert into marquee_players (game_id, player_id)
  select p_game, id from players where is_marquee and not exists (select 1 from marquee_players where game_id = p_game);
$$;

create or replace function public._new_game_rows(p_game int) returns void language sql set search_path = public as $$
  insert into game_settings (game_id, phase) values (p_game, 'setup');
  insert into auction_state (game_id) values (p_game);
  insert into bid_steps (game_id, from_lakh, step_lakh) values (p_game, 0, 10), (p_game, 100, 25), (p_game, 400, 50);
  select _default_teams(p_game);
$$;
select public._default_teams(id) from public.games where id <> 1;

-- What a game is doing follows from what has happened in it, so nobody has to start the season.
create function public._phase() returns text
language sql stable security definer set search_path = public as $$
  select case
    when (select open_room from auction_state) is not null then 'auction'
    when not exists (select 1 from ownerships where acquired_via <> 'retained') then 'setup'
    when exists (select 1 from matches where status = 'done') then 'season'
    when exists (select 1 from lots where status = 'queued') then 'auction'
    when exists (select 1 from auction_sets) and not exists (select 1 from auction_sets where room = 'main') then 'auction'
    else 'season' end
$$;
drop function public.admin_start_season();

-- Admins without a team ---------------------------------------------------------------------------

-- They can chat, shown as "Admin". Bidding still needs a team, because a bid needs a purse.
alter table public.chat_messages alter column participant_id drop not null;
create or replace function public.send_chat(p_body text, p_room text default 'main') returns bigint
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _me();
  mid bigint;
begin
  delete from chat_messages where room = 'auction' and created_at < _auction_chat_since();
  insert into chat_messages (participant_id, body, room) values (me.id, btrim(p_body), p_room) returning id into mid;
  return mid;
end $$;

create function public.admin_take_team(p_participant uuid) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if admin.id is not null then raise exception 'already_in_game'; end if;
  update participants set user_id = _uid(), display_name = 'Admin' where id = p_participant and user_id is null;
  if not found then raise exception 'team_taken'; end if;
end $$;

create or replace function public.admin_add_team(p_code text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  insert into participants (franchise_code, display_name, purse_lakh, rtm_cards)
  values (p_code, 'Nobody yet', (_settings()).starting_purse_lakh, 6);
exception when unique_violation then raise exception 'team_exists';
end $$;

-- Squads as one file ------------------------------------------------------------------------------

create table public.squad_backups (
  id         int generated always as identity primary key,
  game_id    int not null default public._game() references public.games (id) on delete cascade,
  reason     text not null,
  data       jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.squad_backups enable row level security;
revoke all on public.squad_backups from anon, authenticated;
grant select, insert, update, delete on public.squad_backups to game_rules;
grant usage on sequence public.squad_backups_id_seq to game_rules;
create policy "one game at a time" on public.squad_backups to game_rules
  using (game_id = (select public._game())) with check (game_id = (select public._game()));

-- Every squad as it is now, in the form admin_load_squads takes.
create function public._squads() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object('teams', coalesce(jsonb_object_agg(p.franchise_code, jsonb_build_object('rtm', p.rtm_cards, 'players',
    (select coalesce(jsonb_agg(jsonb_build_object('player_id', o.player_id, 'price_lakh', o.price_lakh,
              'via', case when o.acquired_via in ('retained', 'marquee', 'rtm') then o.acquired_via::text else 'auction' end)
              order by o.acquired_via = 'retained' desc, o.id), '[]')
     from ownerships o where o.participant_id = p.id and o.valid_to is null))), '{}'))
  from participants p
$$;

create function public._backup(p_reason text) returns void
language plpgsql set search_path = public as $$
begin
  insert into squad_backups (reason, data) values (p_reason, _squads());
  delete from squad_backups where id not in (select id from squad_backups order by id desc limit 20);
end $$;

create function public._no_player_up() returns void
language plpgsql set search_path = public as $$
begin
  perform 1 from auction_state for update;
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  -- Once players have been traded, their history decides who gets which points.
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;
end $$;

-- Puts one team back to its full purse and no players.
create function public._empty_team(p_participant uuid) returns void
language sql set search_path = public as $$
  delete from ownerships where participant_id = p_participant;
  delete from purse_ledger where participant_id = p_participant;
  update participants set purse_lakh = (_settings()).starting_purse_lakh where id = p_participant;
$$;

-- p: {"teams": {"CSK": {"rtm": 5, "players": [{"player_id": 1, "price_lakh": 1800, "via": "retained"}]}}, "marquee": [ids]}
-- Only the teams in it change. A retained player without a price gets the fixed one for his place in the
-- list; a team without "rtm" gets a card for every retention spot it didn't use.
create function public.admin_load_squads(p jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin    participants := _require_admin();
  s        game_settings := _settings();
  t        record;
  r        record;
  owner    participants;
  capped   int;
  kept     int;
  price    int;
  n        int := 0;
begin
  if jsonb_typeof(p -> 'teams') is distinct from 'object' then raise exception 'no_rows'; end if;
  perform _no_player_up();
  perform _backup('load');

  for t in select key from jsonb_each(p -> 'teams') loop
    select * into owner from participants where franchise_code = t.key;
    if not found then raise exception 'no_such_team' using detail = t.key; end if;
    perform _empty_team(owner.id);
  end loop;

  for t in select key, value from jsonb_each(p -> 'teams') loop
    select * into owner from participants where franchise_code = t.key;
    capped := 0;
    kept := 0;
    for r in select (x.value ->> 'player_id')::int as player_id, (x.value ->> 'price_lakh')::int as price_lakh,
                    coalesce(x.value ->> 'via', 'auction') as via, pl.is_capped, pl.name
             from jsonb_array_elements(coalesce(t.value -> 'players', '[]')) with ordinality x (value, i)
             left join players pl on pl.id = (x.value ->> 'player_id')::int order by x.i loop
      if r.name is null or r.via not in ('retained', 'marquee', 'auction', 'rtm') then raise exception 'invalid_row' using detail = t.key; end if;
      price := r.price_lakh;
      if r.via = 'retained' then
        kept := kept + 1;
        if kept > 6 then raise exception 'too_many_retentions' using detail = t.key; end if;
        if r.is_capped then capped := capped + 1; end if;
        price := coalesce(price, case when r.is_capped then (array[1800, 1400, 1100, 1800, 1400])[capped] else 400 end);
      end if;
      if price is null or price < 0 then raise exception 'invalid_row' using detail = r.name; end if;
      if exists (select 1 from ownerships where player_id = r.player_id and valid_to is null) then
        raise exception 'player_already_owned' using detail = r.name;
      end if;
      if price > (select purse_lakh from participants where id = owner.id) then raise exception 'over_purse' using detail = t.key; end if;
      insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
      values (r.player_id, owner.id, price, r.via::acquisition, '2026-12-01 00:00+05:30');
      perform _apply_purse(owner.id, -price, 'squad file', r.player_id);
      n := n + 1;
    end loop;
    update participants set rtm_cards = coalesce((t.value ->> 'rtm')::int,
      6 - kept - (select count(*) from ownerships where participant_id = owner.id and acquired_via = 'rtm')) where id = owner.id;
    if exists (select 1 from squad_summary where participant_id = owner.id and (slots_left < 0 or overseas_left < 0)) then
      raise exception 'squad_limits' using detail = t.key;
    end if;
  end loop;

  if jsonb_typeof(p -> 'marquee') = 'array'
     and not exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = 'marquee' and l.status <> 'queued') then
    delete from marquee_players where true;
    insert into marquee_players (player_id) select distinct v::int from jsonb_array_elements_text(p -> 'marquee') v;
  end if;

  -- Keep the auction in step: owned players leave the queue, sales that no longer hold can come back,
  -- and "undo" can't reach behind the file.
  delete from lots l where l.status = 'queued'
    and exists (select 1 from ownerships o where o.player_id = l.player_id and o.valid_to is null);
  update lots l set status = 'unsold', sold_to = null, sold_lakh = null, sold_via = null where l.status = 'sold'
    and not exists (select 1 from ownerships o where o.player_id = l.player_id and o.valid_to is null);
  update auction_events set undone_at = clock_timestamp(), undone_by = _uid() where undone_at is null;
  return n;
end $$;

-- The same, for people: names and crores. This is what "Save squads" downloads and what can be loaded again.
create function public.admin_export() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  return jsonb_build_object(
    'app', 'IPL 2027 Auction', 'game', (select name from games), 'saved_at', now(),
    'teams', (select coalesce(jsonb_object_agg(p.franchise_code, jsonb_build_object('rtm', p.rtm_cards, 'players',
        (select coalesce(jsonb_agg(jsonb_build_object('name', pl.name, 'price', o.price_lakh / 100.0,
                  'type', case when o.acquired_via in ('retained', 'marquee', 'rtm') then o.acquired_via::text else 'auction' end,
                  'capped', pl.is_capped, 'overseas', pl.is_overseas, 'role', pl.role, 'ipl_team', pl.ipl_team)
                  order by o.acquired_via = 'retained' desc, o.id), '[]')
         from ownerships o join players pl on pl.id = o.player_id where o.participant_id = p.id and o.valid_to is null))), '{}')
      from participants p where p.user_id is not null or _squad_count(p.id) > 0),
    'marquee', (select coalesce(jsonb_agg(pl.name order by pl.name), '[]') from marquee_players m join players pl on pl.id = m.player_id));
end $$;

-- Retentions can be saved again: the new list replaces the team's old one. Prices are optional.
drop function public.admin_record_retentions(uuid, int[]);
create function public.admin_record_retentions(p_participant uuid, p_players int[], p_prices int[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin  participants := _require_admin();
  me     participants;
  pl     players;
  o      ownerships;
  capped int := 0;
  other  int := 0;
  price  int;
  total  int := 0;
begin
  select * into me from participants where id = p_participant for update;
  if not found then raise exception 'participant_not_found'; end if;
  perform _no_player_up();
  if coalesce(array_length(p_players, 1), 0) > 6 then raise exception 'too_many_retentions'; end if;

  for o in select * from ownerships where participant_id = me.id and acquired_via = 'retained' loop
    delete from ownerships where id = o.id;
    perform _apply_purse(me.id, o.price_lakh, 'retention changed', o.player_id);
  end loop;

  for i in 1 .. coalesce(array_length(p_players, 1), 0) loop
    select * into pl from players where id = p_players[i];
    if not found then raise exception 'player_not_found'; end if;
    if pl.ipl_team <> me.franchise_code then raise exception 'not_from_own_franchise'; end if;
    if pl.is_capped then
      capped := capped + 1;
      if capped > 5 then raise exception 'too_many_capped'; end if;
      price := (array[1800, 1400, 1100, 1800, 1400])[capped];
    else
      other := other + 1;
      if other > 2 then raise exception 'too_many_uncapped'; end if;
      price := 400;
    end if;
    price := coalesce(p_prices[i], price);
    if price < 0 then raise exception 'invalid_row'; end if;
    if exists (select 1 from ownerships where player_id = pl.id and valid_to is null) then raise exception 'player_already_owned'; end if;
    if price > (select purse_lakh from participants where id = me.id) then raise exception 'over_purse' using detail = me.franchise_code; end if;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (pl.id, me.id, price, 'retained', '2026-12-01 00:00+05:30');
    perform _apply_purse(me.id, -price, 'retention', pl.id);
    delete from lots where player_id = pl.id and status = 'queued';
    total := total + price;
  end loop;

  update participants set rtm_cards = greatest(0, 6 - capped - other
    - (select count(*) from ownerships where participant_id = me.id and acquired_via = 'rtm')) where id = me.id;
  return total;
end $$;

-- Clearing and going back --------------------------------------------------------------------------

-- Everything bought in the auctions goes; retentions stay. The word is a guard against a slip of the thumb.
create function public.admin_clear_auction(p_word text) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  t     participants;
  r     record;
begin
  if upper(btrim(coalesce(p_word, ''))) <> 'YES' then raise exception 'wrong_word'; end if;
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;
  perform 1 from auction_state for update;
  perform _backup('clear');
  update auction_state set open_room = null, current_lot_id = null where true;
  delete from auction_sets where true;
  for t in select * from participants loop
    create temporary table if not exists kept (player_id int, price_lakh int) on commit drop;
    delete from kept where true;
    insert into kept select player_id, price_lakh from ownerships where participant_id = t.id and acquired_via = 'retained' order by id;
    perform _empty_team(t.id);
    for r in select * from kept loop
      insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
      values (r.player_id, t.id, r.price_lakh, 'retained', '2026-12-01 00:00+05:30');
      perform _apply_purse(t.id, -r.price_lakh, 'retention', r.player_id);
    end loop;
    update participants set rtm_cards = greatest(0, 6 - (select count(*) from kept)) where id = t.id;
  end loop;
end $$;

-- Goes back to the squads from before the last load or clear. Doing it twice returns to where you were.
create function public.admin_restore_squads() returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  b     squad_backups;
begin
  select * into b from squad_backups order by id desc limit 1;
  if not found then raise exception 'no_backup'; end if;
  return admin_load_squads(b.data);
end $$;

-- Auction rooms -----------------------------------------------------------------------------------

-- Opening a room that hasn't started makes its sets on the spot, from whoever is still free.
create or replace function public.admin_open_room(p_room text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if p_room is not null and p_room not in ('marquee', 'main') then raise exception 'invalid_room'; end if;
  perform 1 from auction_state for update;
  if exists (select 1 from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
  if p_room is not null and not exists (select 1 from lots l join auction_sets x on x.id = l.set_id
                                        where x.room = p_room and l.status <> 'queued') then
    if admin_build_sets(case p_room when 'marquee' then 250 else 25 end, null, p_room) = 0 then raise exception 'no_sets'; end if;
  end if;
  update auction_state set open_room = p_room, current_lot_id = null where true;
end $$;

create or replace function public.admin_set_marquee(p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from lots l join auction_sets x on x.id = l.set_id where x.room = 'marquee' and l.status <> 'queued') then
    raise exception 'marquee_started';
  end if;
  delete from auction_sets where room = 'marquee';
  delete from marquee_players where true;
  insert into marquee_players (player_id) select distinct unnest(p_players);
  return (select count(*) from marquee_players);
end $$;

-- Reading -----------------------------------------------------------------------------------------

create or replace function public.declare_power(p_match_id integer, p_kind text, p_target integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  me participants := _player();
  m  matches;
  t  players;
  owner uuid;
begin
  if p_kind is null or p_kind not in ('surge', 'kill') then raise exception 'invalid_card'; end if;
  -- One declaration at a time per match, so "first valid one wins" is exact, and per team, so nobody overspends.
  select * into m from matches where id = p_match_id for update;
  if not found then raise exception 'no_such_match'; end if;
  perform 1 from participants where id = me.id for update;
  if _power_locked(m) then raise exception 'too_late'; end if;
  if _cards_left(me.id, p_kind) <= 0 then raise exception 'none_left'; end if;

  if p_kind = 'surge' then
    if exists (select 1 from power_cards where participant_id = me.id and match_id = m.id and kind = 'surge') then
      raise exception 'already_declared';
    end if;
    p_target := null;
  else
    select * into t from players where id = p_target;
    if not found or t.ipl_team not in (m.home, m.away) then raise exception 'not_in_this_match'; end if;
    select participant_id into owner from ownerships where player_id = t.id and valid_to is null;
    if owner is null then raise exception 'nobody_owns_him'; end if;
    if owner = me.id then raise exception 'own_player'; end if;
    if exists (select 1 from power_cards where match_id = m.id and kind = 'kill' and target_player_id = t.id) then
      raise exception 'already_targeted';
    end if;
  end if;

  insert into power_cards (participant_id, match_id, kind, target_player_id) values (me.id, m.id, p_kind, p_target);
  -- The rulebook wants declarations made in front of the group.
  insert into chat_messages (participant_id, body) values (me.id,
    case p_kind when 'surge' then 'Power Surge for ' || m.home || ' v ' || m.away
                else 'Kill Switch on ' || t.name || ' for ' || m.home || ' v ' || m.away end);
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
    'default_timer', (select default_timer_seconds from auction_state),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where undone_at is null order by id desc limit 1),
    'squads', (select coalesce(jsonb_agg(to_jsonb(ss) order by ss.franchise_code), '[]') from squad_summary ss where exists (select 1 from participants p where p.id = ss.participant_id and (p.user_id is not null or _squad_count(p.id) > 0)))
  );
end $$;
create or replace function public.leaderboard()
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
    'rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'participant_id', p.id, 'points', coalesce(t.points, 0), 'last_day_points', coalesce(t.last_points, 0),
        'surges_left', _cards_left(p.id, 'surge'), 'kills_left', _cards_left(p.id, 'kill'))
        order by coalesce(t.points, 0) desc, p.franchise_code), '[]')
      from participants p
      left join (select participant_id, sum(points) as points,
                        sum(points) filter (where (starts_at at time zone 'Asia/Kolkata')::date = last) as last_points
                 from _scored group by participant_id) t on t.participant_id = p.id
      where (p.user_id is not null or _squad_count(p.id) > 0)));
end $$;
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
                'taken', p.user_id is not null, 'is_admin', p.is_admin, 'rtm_cards', p.rtm_cards,
                'players', _squad_count(p.id),
                'retained', (select count(*) from ownerships o where o.participant_id = p.id and o.acquired_via = 'retained'))
                order by p.franchise_code), '[]') from participants p),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', j.id, 'email', j.email, 'display_name', j.display_name,
                   'code', j.franchise_code) order by j.id), '[]') from join_requests j where j.status = 'pending'))
  from games g);
end $$;

-- Who runs what: as in the games migration, everything new runs behind the wall.
grant create on schema public to game_rules;
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname as name from pg_proc p
           where p.pronamespace = 'public'::regnamespace
             and p.proname in ('_default_rulebook', '_phase', '_squads', '_backup', '_no_player_up', '_empty_team', 'admin_take_team', 'admin_load_squads',
                               'admin_export', 'admin_record_retentions', 'admin_clear_auction', 'admin_restore_squads') loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('alter function %s owner to game_rules', f.sig);
    if f.name like '\_%' then execute format('revoke execute on function %s from authenticated', f.sig);
    else execute format('grant execute on function %s to authenticated', f.sig); end if;
  end loop;
end $$;
revoke create on schema public from game_rules;
revoke execute on function public._default_teams(int) from public, anon, authenticated;

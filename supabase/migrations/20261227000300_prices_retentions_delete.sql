-- No Mini Auction in the app, prices settle in every swap, everyone keeps their own players, and a game can be deleted.

drop trigger broadcast_mini on public.game_settings;
drop function public.admin_set_mini(timestamptz);
alter table public.game_settings drop column mini_at;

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

create or replace function public._default_rulebook() returns text language sql immutable set search_path = public as $$ select $rules$## The game
- Each person runs one IPL franchise for the whole season.
- The winner is the team with the most Dream11 points after the IPL final.

## Money and squads
- Every team starts with ₹120 Cr.
- A squad is 18 to 25 players, with at most 8 overseas.
- You can spend everything. Nothing is held back for the 18-player minimum.
- A team with fewer than 18 players when the first IPL match starts is out. Its players become unsold.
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
- Trades are allowed all season: players for players, or money for a player. Both teams must agree.
- Report a trade by Sunday 11:59 PM. It counts from Monday, so Sunday's matches still belong to the old team.
- When players are swapped, each is worth what he was bought or retained for. The difference moves between the two purses by itself. Either team can add extra money.
- When a player is bought for money alone, only the agreed amount moves. A player's own price never changes.

## Injury replacements
- A replacement is allowed only when a player is officially out for the whole IPL season.
- The new player costs the same as the one he replaces. If two teams want the same player, the first request wins.
$rules$ $$;

update public.games set rulebook = replace(rulebook, E'- Trades are allowed until the Mini Auction: players for players, or money for a player. Both teams must agree.', E'- Trades are allowed all season: players for players, or money for a player. Both teams must agree.')
  where position(E'- Trades are allowed until the Mini Auction: players for players, or money for a player. Both teams must agree.' in rulebook) > 0;
update public.games set rulebook = replace(rulebook, E'- Players are worth what they were bought or retained for. The difference moves between the two purses.', E'- When players are swapped, each is worth what he was bought or retained for. The difference moves between the two purses by itself. Either team can add extra money.\n- When a player is bought for money alone, only the agreed amount moves. A player''s own price never changes.')
  where position(E'- Players are worth what they were bought or retained for. The difference moves between the two purses.' in rulebook) > 0;
update public.games set rulebook = replace(rulebook, E'## Mini Auction\n- It takes place about halfway through the season.\n- Only unsold players are in it, also those of teams that are out.\n- No points count for anyone on that calendar day. The new squads count from the next day.\n- Money left over after the Mini Auction expires.\n\n', E'')
  where position(E'## Mini Auction\n- It takes place about halfway through the season.\n- Only unsold players are in it, also those of teams that are out.\n- No points count for anyone on that calendar day. The new squads count from the next day.\n- Money left over after the Mini Auction expires.\n\n' in rulebook) > 0;

-- Trades: the price difference -------------------------------------------------------------------

-- What the first team pays because it gets the more expensive players. Below zero: the other team pays.
-- from_lakh and to_lakh stay what they were: money the two agreed on, now on top of this.
alter table public.trades add column diff_lakh int not null default 0;
create function public._trade_diff(p_give int[], p_get int[]) returns int
language sql stable set search_path = public as $$
  select case when coalesce(cardinality(p_give), 0) = 0 or coalesce(cardinality(p_get), 0) = 0 then 0 else
    ((select coalesce(sum(price_lakh), 0) from ownerships where valid_to is null and player_id = any (p_get))
     - (select coalesce(sum(price_lakh), 0) from ownerships where valid_to is null and player_id = any (p_give)))::int end
$$;

create or replace function public._check_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_give_lakh int, p_get_lakh int) returns void
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
  net int; -- what the first team pays in all
  r record;
begin
  if _phase() <> 'season' then raise exception 'trades_closed'; end if;
  p_give := coalesce(p_give, '{}');
  p_get := coalesce(p_get, '{}');
  if p_give_lakh is null or p_get_lakh is null or p_give_lakh < 0 or p_get_lakh < 0 or (p_give_lakh > 0 and p_get_lakh > 0) then
    raise exception 'invalid_money';
  end if;
  if (cardinality(p_give) = 0 and p_give_lakh = 0) or (cardinality(p_get) = 0 and p_get_lakh = 0) then raise exception 'one_side_empty'; end if;
  if exists (select 1 from participants where id in (p_from, p_to) and out_at is not null) then raise exception 'team_out'; end if;
  if (select count(distinct x) from unnest(p_give || p_get) x) <> cardinality(p_give) + cardinality(p_get) then
    raise exception 'invalid_trade';
  end if;
  for r in select x.id, x.owner, pl.name from (select unnest(p_give) id, p_from as owner union all select unnest(p_get), p_to) x
           left join players pl on pl.id = x.id loop
    if not exists (select 1 from ownerships where player_id = r.id and participant_id = r.owner and valid_to is null) then
      raise exception 'player_moved_on' using detail = coalesce(r.name, r.id::text);
    end if;
  end loop;
  net := p_give_lakh - p_get_lakh + _trade_diff(p_give, p_get);
  for r in select p.*, x.pays, x.gone, x.come from (values (p_from, greatest(net, 0), p_give, p_get), (p_to, greatest(-net, 0), p_get, p_give)) x (pid, pays, gone, come)
           join participants p on p.id = x.pid loop
    if r.purse_lakh < r.pays then raise exception 'not_enough_money' using detail = r.franchise_code; end if;
    if cardinality(r.come) > cardinality(r.gone) and _squad_count(r.id) - cardinality(r.gone) + cardinality(r.come) > s.max_squad then
      raise exception 'squad_full' using detail = r.franchise_code;
    end if;
    if (select count(*) from players where id = any (r.come) and is_overseas) > (select count(*) from players where id = any (r.gone) and is_overseas)
       and (select count(*) from ownerships o join players pl on pl.id = o.player_id where o.participant_id = r.id and o.valid_to is null and pl.is_overseas)
           - (select count(*) from players where id = any (r.gone) and is_overseas)
           + (select count(*) from players where id = any (r.come) and is_overseas) > s.max_overseas then
      raise exception 'too_many_overseas' using detail = r.franchise_code;
    end if;
  end loop;
end $$;

create or replace function public.trade_offer(p_to uuid, p_give int[], p_get int[], p_give_lakh int default 0, p_get_lakh int default 0) returns int
language plpgsql security definer set search_path = public as $$
declare
  me participants := _player();
  other participants;
  tid int;
begin
  if p_to = me.id then raise exception 'own_team'; end if;
  perform 1 from participants where id in (me.id, p_to) order by id for update;
  select * into other from participants where id = p_to;
  if not found or other.user_id is null then raise exception 'nobody_there'; end if;
  perform _check_trade(me.id, p_to, p_give, p_get, p_give_lakh, p_get_lakh);
  if (select count(*) from trades t where t.from_id = me.id and _trade_status(t) = 'open') >= 20 then raise exception 'too_many_offers'; end if;
  insert into trades (from_id, to_id, from_lakh, to_lakh, diff_lakh, ends_at) values (me.id, p_to, p_give_lakh, p_get_lakh, _trade_diff(p_give, p_get), _next_monday()) returning id into tid;
  insert into trade_players (trade_id, player_id, giver_id)
    select tid, x, me.id from unnest(p_give) x union all select tid, x, p_to from unnest(p_get) x;
  insert into trade_log (trade_id, what, actor) values (tid, 'offered', _uid());
  return tid;
end $$;

create or replace function public.trade_answer(p_id int, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare
  me  participants := _player();
  t   trades := _lock_trade(p_id);
  mon timestamptz := _next_monday();
  r   record;
  o   ownerships;
  nid bigint;
  give int[];
  get int[];
  net int := t.from_lakh - t.to_lakh + t.diff_lakh;
begin
  if t.to_id <> me.id then raise exception 'no_such_trade'; end if;
  if _trade_status(t) <> 'open' then raise exception 'already_changed'; end if;
  if not coalesce(p_accept, false) then
    update trades set status = 'ignored', answered_at = clock_timestamp() where id = t.id;
    insert into trade_log (trade_id, what, actor) values (t.id, 'ignored', _uid());
    return;
  end if;

  give := (select array_agg(player_id) from trade_players where trade_id = t.id and giver_id = t.from_id);
  get := (select array_agg(player_id) from trade_players where trade_id = t.id and giver_id = t.to_id);
  perform _check_trade(t.from_id, t.to_id, give, get, t.from_lakh, t.to_lakh);
  -- Nobody pays another amount than the one he said yes to.
  if _trade_diff(give, get) <> t.diff_lakh then raise exception 'prices_changed'; end if;

  -- The squad changes now. Matches before Monday still count for the old team, because points follow these dates.
  for r in select * from trade_players where trade_id = t.id order by player_id loop
    select * into o from ownerships where player_id = r.player_id and valid_to is null for update;
    update ownerships set valid_to = greatest(o.valid_from, mon) where id = o.id;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
    values (o.player_id, case when r.giver_id = t.from_id then t.to_id else t.from_id end, o.price_lakh, 'trade', greatest(o.valid_from, mon))
    returning id into nid;
    update trade_players set old_row = o.id, new_row = nid where trade_id = t.id and player_id = r.player_id;
  end loop;
  if net <> 0 then
    perform _apply_purse(t.from_id, -net, 'trade ' || t.id);
    perform _apply_purse(t.to_id, net, 'trade ' || t.id);
  end if;
  update trades set status = 'accepted', answered_at = clock_timestamp(), counts_from = mon where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'accepted', _uid());

  -- Other open offers with one of these players can't happen any more.
  for r in update trades x set status = 'ended', answered_at = clock_timestamp()
           where x.status = 'open' and x.id <> t.id
             and exists (select 1 from trade_players a join trade_players b on b.player_id = a.player_id where a.trade_id = x.id and b.trade_id = t.id)
           returning x.id loop
    insert into trade_log (trade_id, what) values (r.id, 'ended');
  end loop;
end $$;

create or replace function public.trades_view() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return jsonb_build_object('open', _phase() = 'season',
    'trades', (select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'from_id', t.from_id, 'to_id', t.to_id,
        'from_lakh', t.from_lakh, 'to_lakh', t.to_lakh, 'diff_lakh', t.diff_lakh, 'status', _trade_status(t),
        'created_at', t.created_at, 'ends_at', t.ends_at, 'answered_at', t.answered_at, 'reversed_at', t.reversed_at,
        'players', (select jsonb_agg(jsonb_build_object('id', pl.id, 'name', pl.name, 'giver_id', tp.giver_id) order by pl.name)
                    from trade_players tp join players pl on pl.id = tp.player_id where tp.trade_id = t.id))
        order by coalesce(t.answered_at, t.created_at) desc, t.id desc), '[]')
      from trades t
      where t.status in ('accepted', 'reversed')
         or (me.id in (t.from_id, t.to_id) and coalesce(t.answered_at, t.ends_at) > now() - interval '14 days')));
end $$;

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
  for r in select p.id, p.franchise_code, p.purse_lakh, x.back from (values (t.from_id, t.from_lakh - t.to_lakh + t.diff_lakh), (t.to_id, t.to_lakh - t.from_lakh - t.diff_lakh)) x (pid, back)
           join participants p on p.id = x.pid where x.back <> 0 loop
    if r.purse_lakh + r.back < 0 then raise exception 'not_enough_money' using detail = r.franchise_code; end if;
    perform _apply_purse(r.id, r.back, 'trade ' || t.id || ' reversed');
  end loop;
  update trades set status = 'reversed', reversed_at = clock_timestamp() where id = t.id;
  insert into trade_log (trade_id, what, actor) values (t.id, 'reversed', _uid());
end $$;

-- Retentions: every team chooses its own ----------------------------------------------------------

create function public._save_retentions(p_participant uuid, p_players int[], p_prices int[] default null) returns int
language plpgsql set search_path = public as $$
declare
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
  if me.out_at is not null then raise exception 'team_out'; end if;
  perform _no_player_up();
  if _auction_begun() then raise exception 'retentions_locked'; end if;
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

create or replace function public.admin_record_retentions(p_participant uuid, p_players int[], p_prices int[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  return _save_retentions(p_participant, p_players, p_prices);
end $$;
-- At the fixed prices. Another price is for an admin to type.
create function public.keep_players(p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare me participants := _player();
begin
  return _save_retentions(me.id, p_players, null);
end $$;

-- Deleting a game ----------------------------------------------------------------------------------

create function public.owner_delete_game(p_game int, p_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_owner();
  perform 1 from games where id = p_game and lower(btrim(name)) = lower(btrim(coalesce(p_name, ''))) for update;
  if not found then raise exception 'wrong_name'; end if;
  if exists (select 1 from lots where game_id = p_game and status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide')) then
    raise exception 'lot_in_progress';
  end if;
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

grant create on schema public to game_rules;
alter function public._trade_diff(int[], int[]) owner to game_rules;
alter function public._save_retentions(uuid, int[], int[]) owner to game_rules;
alter function public.keep_players(int[]) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._trade_diff(int[], int[]), public._save_retentions(uuid, int[], int[]) from public, anon, authenticated;
revoke execute on function public.keep_players(int[]), public.owner_delete_game(int, text) from public, anon;
grant execute on function public.keep_players(int[]), public.owner_delete_game(int, text) to authenticated;

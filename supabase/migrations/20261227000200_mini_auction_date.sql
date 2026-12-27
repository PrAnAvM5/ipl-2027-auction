-- Rules agreed on 27 December: a trade may leave a team under 18, players are never released, and the Mini Auction gets a date.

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
- Trades are allowed until the Mini Auction: players for players, or money for a player. Both teams must agree.
- Report a trade by Sunday 11:59 PM. It counts from Monday, so Sunday's matches still belong to the old team.
- Players are worth what they were bought or retained for. The difference moves between the two purses.

## Mini Auction
- It takes place about halfway through the season.
- Only unsold players are in it, also those of teams that are out.
- No points count for anyone on that calendar day. The new squads count from the next day.
- Money left over after the Mini Auction expires.

## Injury replacements
- A replacement is allowed only when a player is officially out for the whole IPL season.
- The new player costs the same as the one he replaces. If two teams want the same player, the first request wins.
$rules$ $$;

-- Games with a rulebook of their own: only these lines change, and only where nobody has reworded them.
update public.games set rulebook = replace(rulebook, E'- Player-for-player trades are allowed until the Mini Auction. Both teams must agree.', E'- Trades are allowed until the Mini Auction: players for players, or money for a player. Both teams must agree.')
  where position(E'- Player-for-player trades are allowed until the Mini Auction. Both teams must agree.' in rulebook) > 0;
update public.games set rulebook = replace(rulebook, E'- Trades for money and releases are allowed only in the window before the Mini Auction. A release refunds the original price.\n', E'')
  where position(E'- Trades for money and releases are allowed only in the window before the Mini Auction. A release refunds the original price.\n' in rulebook) > 0;
update public.games set rulebook = replace(rulebook, E'- You can spend everything. Nothing is held back for the 18-player minimum.\n', E'- You can spend everything. Nothing is held back for the 18-player minimum.\n- A team with fewer than 18 players when the first IPL match starts is out. Its players become unsold.\n')
  where position(E'- You can spend everything. Nothing is held back for the 18-player minimum.\n' in rulebook) > 0;
update public.games set rulebook = replace(rulebook, E'- It takes place about halfway through the season.\n', E'- It takes place about halfway through the season.\n- Only unsold players are in it, also those of teams that are out.\n')
  where position(E'- It takes place about halfway through the season.\n' in rulebook) > 0;

-- How many players a team has counts once: when the first IPL match starts.
create or replace function public._check_trade(p_from uuid, p_to uuid, p_give int[], p_get int[], p_give_lakh int, p_get_lakh int) returns void
language plpgsql set search_path = public as $$
declare
  s game_settings := _settings();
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
  for r in select p.*, x.pays, x.gone, x.come from (values (p_from, p_give_lakh, p_give, p_get), (p_to, p_get_lakh, p_get, p_give)) x (pid, pays, gone, come)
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

alter table public.game_settings add column mini_at timestamptz; -- when the Mini Auction is planned
create function public.admin_set_mini(p_at timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if p_at <= now() or p_at > now() + interval '1 year' then raise exception 'invalid_date'; end if;
  update game_settings set mini_at = p_at where true;
end $$;
create trigger broadcast_mini after update of mini_at on public.game_settings
  for each row when (old.mini_at is distinct from new.mini_at) execute function public._broadcast_room();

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
    'mini', case when _phase() = 'season' then jsonb_build_object('at', (select mini_at from game_settings),
      'unsold', (select count(*) from players pl where not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null))) end,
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

grant create on schema public to game_rules;
alter function public.admin_set_mini(timestamptz) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public.admin_set_mini(timestamptz) from public, anon;
grant execute on function public.admin_set_mini(timestamptz) to authenticated;

-- Right to match in the whole auction, marquee and main. Retained and RTM players share one set of limits.

-- The cards already keep the total at 6. This is the other half: at most 5 capped and 2 uncapped.
create function public._rtm_room(p_participant uuid, p_player int) returns boolean
language sql stable set search_path = public as $$
  select count(o.id) < case when pl.is_capped then 5 else 2 end
  from players pl left join (ownerships o join players mine on mine.id = o.player_id)
    on o.participant_id = p_participant and o.valid_to is null and o.acquired_via in ('retained', 'rtm') and mine.is_capped = pl.is_capped
  where pl.id = p_player group by pl.is_capped
$$;

create or replace function public._close_bidding(l lots, p_kind text)
 RETURNS lots
 LANGUAGE plpgsql
 SET search_path = public
AS $$
declare
  s      game_settings := _settings();
  holder uuid;
  ev     bigint;
  r      lots;
begin
  if l.leader_id is null then
    perform _log(l, p_kind || '_unsold');
    update lots set status = 'unsold', deadline = null, version = version + 1, updated_at = now()
    where id = l.id returning * into r;
    return r;
  end if;

  select p.id into holder
  from participants p join players pl on pl.ipl_team = p.franchise_code
  where pl.id = l.player_id and p.rtm_cards > 0 and _rtm_room(p.id, l.player_id) and p.user_id is not null and p.id <> l.leader_id
    and _eligibility(p.id, l.player_id, l.current_lakh) is null;

  if holder is not null then
    perform _log(l, 'rtm_offered', jsonb_build_object('holder', holder));
    update lots set status = 'rtm_offer', rtm_holder_id = holder,
                    deadline = clock_timestamp() + make_interval(secs => s.rtm_window_seconds),
                    version = version + 1, updated_at = now()
    where id = l.id returning * into r;
    return r;
  end if;

  ev := _log(l, p_kind || '_sold');
  return _finalize(l, l.leader_id, l.current_lakh, _via(l), ev);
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
- RTM works in the whole auction, marquee and main. You get one card for every retention spot you didn't use.
- Retained and RTM players share the same limits: 6 in all, at most 5 capped and 2 uncapped. With 3 capped players retained, you can still RTM 3: at most 2 capped and 2 uncapped.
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

-- A game that has held its auction keeps the rule it was played by.
update public.games g set rulebook = replace(rulebook, E'- RTM exists only in the marquee auction. You get one card for every retention spot you didn''t use.', E'- RTM works in the whole auction, marquee and main. You get one card for every retention spot you didn''t use.\n- Retained and RTM players share the same limits: 6 in all, at most 5 capped and 2 uncapped. With 3 capped players retained, you can still RTM 3: at most 2 capped and 2 uncapped.')
  where position(E'- RTM exists only in the marquee auction. You get one card for every retention spot you didn''t use.' in rulebook) > 0 and not exists (select 1 from public.ownerships o where o.game_id = g.id and o.acquired_via <> 'retained');

grant create on schema public to game_rules;
alter function public._rtm_room(uuid, int) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._rtm_room(uuid, int) from public, anon, authenticated;

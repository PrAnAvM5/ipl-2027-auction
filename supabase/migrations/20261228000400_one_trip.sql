-- Opening a game took nine questions to the database, each with its own way there and back. Now it is one.
-- It runs as the caller, so every part keeps its own rules about who may see what.
create function public.open_game(p_game int) returns jsonb
language plpgsql set search_path = public as $$ -- not "stable": team_chats() also clears messages older than 30 days
declare
  header jsonb := game_header(p_game);
  room   jsonb;
  season boolean;
begin
  if header is null then return null; end if;
  room := room_state();
  season := room ->> 'phase' = 'season' and room ->> 'open_room' is null;
  return jsonb_build_object('game', header, 'room', room, 'first',
    jsonb_build_object('trades_view', trades_view(), 'replacements_view', replacements_view(), 'team_chats', team_chats(), 'chat_main', chat_feed('main'))
    -- The leaderboard is the first page once the season is on; until then it is the auction with its chat.
    || case when season then jsonb_build_object('leaderboard', leaderboard()) else jsonb_build_object('chat_auction', chat_feed('auction')) end
    || case when season and header ->> 'participant_id' is not null
         then jsonb_build_object('team_points', team_points((header ->> 'participant_id')::uuid)) else '{}' end);
end $$;
revoke execute on function public.open_game(int) from public, anon;
grant execute on function public.open_game(int) to authenticated;

-- With his role, so the page doesn't have to read all 249 players for four stickers.
CREATE OR REPLACE FUNCTION public.team_points(p_participant uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path = public
AS $$
declare me participants := _me();
begin
  return (
    select coalesce(jsonb_agg(jsonb_build_object('player_id', pl.id, 'name', pl.name, 'ipl_team', pl.ipl_team, 'role', pl.role,
             'matches', coalesce(t.n, 0), 'points', coalesce(t.points, 0), 'owned', o.id is not null)
             order by coalesce(t.points, 0) desc, pl.name), '[]')
    from (select player_id, count(*) n, sum(points) points from _scored where participant_id = p_participant group by player_id) t
    full join (select * from ownerships where participant_id = p_participant and valid_to is null) o using (player_id)
    join players pl on pl.id = player_id);
end $$;

-- When a player comes up, the live message brings him along. Phones show him at once instead of asking first.
CREATE OR REPLACE FUNCTION public._lot_json(l lots)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path = public
AS $$
  select to_jsonb(l) || jsonb_build_object(
    'up', case when l.status = 'live' and l.leader_id is null then (
      select jsonb_build_object('player', jsonb_build_object('id', pl.id, 'name', pl.name, 'role', pl.role, 'nationality', pl.nationality, 'ipl_team', pl.ipl_team, 'is_overseas', pl.is_overseas, 'is_capped', pl.is_capped),
        'set', jsonb_build_object('name', s.name, 'ordinal', s.ordinal, 'room', s.room, 'count', (select count(*) from auction_sets x where x.room = s.room and x.game_id = l.game_id),
                                  'size', (select count(*) from lots x where x.set_id = s.id)))
      from players pl, auction_sets s where pl.id = l.player_id and s.id = l.set_id) end,
    'server_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'bids', (select coalesce(jsonb_agg(b order by b.id desc), '[]')
             from (select id, participant_id, amount_lakh from bids where lot_id = l.id and undone_at is null order by id desc limit 4) b),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where game_id = l.game_id and undone_at is null order by id desc limit 1))
$$;

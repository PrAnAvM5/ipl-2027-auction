-- The auction's chat and the forecast come along as well, so a phone has nothing left to ask when a game opens.
create or replace function public.open_game(p_game int) returns jsonb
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
    jsonb_build_object('trades_view', trades_view(), 'replacements_view', replacements_view(), 'team_chats', team_chats(), 'chat_main', chat_feed('main'), 'chat_auction', chat_feed('auction'))
    -- The leaderboard is the first page once the season is on.
    || case when season then jsonb_build_object('leaderboard', leaderboard(), 'forecast_view', forecast_view()) else '{}' end
    || case when season and header ->> 'participant_id' is not null
         then jsonb_build_object('team_points', team_points((header ->> 'participant_id')::uuid)) else '{}' end);
end $$;

-- The main auction was held outside the app, so an admin loads its result in one go.
-- All or nothing: every row is checked first, and any problem leaves the league unchanged.
create function public.admin_load_results(p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  r     record;
  bad   text;
begin
  -- Loading again corrects mistakes, but must never wipe a season that is under way.
  if exists (select 1 from ownerships where valid_to is not null or acquired_via in ('trade', 'replacement')) then
    raise exception 'season_started';
  end if;

  create temporary table result_rows on commit drop as
  select (x ->> 'player_id')::int as player_id, x ->> 'team' as team, (x ->> 'price_lakh')::int as price_lakh,
         coalesce(nullif(x ->> 'via', ''), 'auction')::acquisition as via, p.id as participant_id, pl.is_overseas
  from jsonb_array_elements(p_rows) x
  left join participants p on p.franchise_code = x ->> 'team'
  left join players pl on pl.id = (x ->> 'player_id')::int;

  if not exists (select 1 from result_rows) then raise exception 'no_rows'; end if;
  if exists (select 1 from result_rows where participant_id is null or is_overseas is null
             or price_lakh is null or price_lakh < 0 or via not in ('retained', 'marquee', 'auction', 'rtm')) then
    raise exception 'invalid_row';
  end if;
  if exists (select 1 from result_rows group by player_id having count(*) > 1) then raise exception 'player_twice'; end if;
  select team into bad from result_rows group by team having sum(price_lakh) > s.starting_purse_lakh limit 1;
  if found then raise exception 'over_purse' using detail = bad; end if;
  select team into bad from result_rows group by team
  having count(*) > s.max_squad or count(*) filter (where is_overseas) > s.max_overseas limit 1;
  if found then raise exception 'squad_limits' using detail = bad; end if;

  -- Clears any practice auction along with an earlier version of the result.
  delete from auction_sets where true;
  delete from ownerships where true;
  delete from purse_ledger where true;
  update participants set purse_lakh = s.starting_purse_lakh, rtm_cards = 0 where true;

  for r in select * from result_rows loop
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
    values (r.player_id, r.participant_id, r.price_lakh, r.via);
    perform _apply_purse(r.participant_id, -r.price_lakh, 'main auction result', r.player_id);
  end loop;
  update game_settings set phase = 'season' where id;
  drop table result_rows;
  return jsonb_array_length(p_rows);
end $$;

revoke execute on function public.admin_load_results(jsonb) from public, anon;
grant execute on function public.admin_load_results(jsonb) to authenticated;

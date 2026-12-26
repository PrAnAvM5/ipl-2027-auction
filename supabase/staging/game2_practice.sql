-- Staging only, once: Game 2 becomes a practice game with all eight test teams, SRH as co-admin, and random
-- retentions, ready to start with the marquee set. Later deploys leave it alone. Without the test logins, as in
-- production, it does nothing.
do $practice$
declare
  t     record;
  picks int[];
begin
  if (select count(*) from auth.users where email like '%@ipl2027.test') < 8 then raise notice 'No test teams here.'; return; end if;
  if (select count(*) from public.participants p join auth.users u on u.id = p.user_id where p.game_id = 2 and u.email like '%@ipl2027.test') >= 8 then
    raise notice 'Game 2 is already set up.'; return;
  end if;
  perform set_config('app.game_now', '2', true);
  update public.auction_state set open_room = null, current_lot_id = null where game_id = 2;
  delete from public.replacements where game_id = 2;
  delete from public.trades where game_id = 2;
  delete from public.auction_sets where game_id = 2;
  delete from public.chat_messages where game_id = 2;
  delete from public.ownerships where game_id = 2;
  delete from public.purse_ledger where game_id = 2;
  delete from public.join_requests where game_id = 2;
  delete from public.squad_backups where game_id = 2;
  update public.participants set user_id = null, email = null, is_admin = false, display_name = 'Nobody yet', leave_asked_at = null,
    rtm_cards = 6, purse_lakh = (select starting_purse_lakh from public.game_settings where game_id = 2) where game_id = 2;
  update public.participants p set user_id = u.id, email = u.email, display_name = p.franchise_code || ' owner', is_admin = p.franchise_code in ('CSK', 'SRH')
    from auth.users u where p.game_id = 2 and u.email = lower(p.franchise_code) || '@ipl2027.test';

  perform set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), true);
  for t in select id, franchise_code from public.participants where game_id = 2 and user_id is not null order by franchise_code loop
    select array_agg(id) into picks from (
      (select id from public.players where ipl_team = t.franchise_code and is_capped order by random() limit 1 + floor(random() * 4)::int)
      union all
      (select id from public.players where ipl_team = t.franchise_code and not is_capped order by random() limit floor(random() * 3)::int)) x;
    perform public.admin_record_retentions(t.id, picks);
  end loop;
  perform public._ensure_sets();
  if (select (public.health_check() ->> 'owned_in_sets')::int) > 0 then raise exception 'A retained player is in a set'; end if;
end $practice$;

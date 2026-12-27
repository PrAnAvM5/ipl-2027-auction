-- Removes the bots' logins and both of their games. A no-op when there are none.
delete from public.replacements where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.trades where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.power_cards where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.auction_sets where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.chat_messages where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.ownerships where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.purse_ledger where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.squad_backups where game_id in (select id from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %');
delete from public.games where name in ('Stress test', 'Bot game') or name like 'Load test %';
delete from auth.users where email like '%@bots.ipl2027.test';

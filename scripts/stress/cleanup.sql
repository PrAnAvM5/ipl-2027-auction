-- Removes what the stress tests made: games with the hidden mark 'test' (never by name), and the bots' logins.
select public._drop_game(id) from public.games where made_by = 'test';
delete from auth.users where email like '%@bots.ipl2027.test';

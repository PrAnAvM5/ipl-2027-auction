-- Who is online: a live topic of its own for each game, so it can never slow down or block the auction.
-- It holds team ids and nothing else, and nothing is stored: the live service forgets a team when its phone leaves.
create or replace function public._may_listen(p_topic text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from participants where user_id = auth.uid() and p_topic in ('auction:' || game_id, 'online:' || game_id, 'team:' || id))
      or (_is_owner() and (p_topic like 'auction:%' or p_topic like 'online:%'))
$$;

-- The only thing a phone may ever send over the live connection: that it is here.
create policy "participants show that they are online" on realtime.messages for insert to authenticated
  with check (extension = 'presence' and (select realtime.topic()) like 'online:%' and public._may_listen((select realtime.topic())));

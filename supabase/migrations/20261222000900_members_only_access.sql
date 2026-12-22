-- Anyone with a Google account can create a login, so being signed in is not enough:
-- only accounts linked to a franchise may read league data, and nobody's email is readable.

create function public.is_participant() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from participants where user_id = auth.uid())
$$;
revoke execute on function public.is_participant() from public, anon;
grant execute on function public.is_participant() to authenticated;

do $$
declare t text;
begin
  foreach t in array array['game_settings', 'franchises', 'participants', 'players', 'ownerships',
                           'purse_ledger', 'auction_sets', 'lots', 'auction_state', 'auction_events',
                           'bids', 'chat_messages']
  loop
    execute format('drop policy "participants read" on public.%I', t);
    -- The subselect makes Postgres evaluate the check once per query, not once per row.
    execute format('create policy "members read" on public.%I for select to authenticated
                    using ((select public.is_participant()))', t);
  end loop;
end $$;

revoke select on public.participants from authenticated;
grant select (id, user_id, display_name, franchise_code, is_admin, purse_lakh, rtm_cards, created_at)
  on public.participants to authenticated;

-- Only a login whose email is confirmed may claim a franchise. Google logins always are.
create or replace function public._link_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.email_confirmed_at is not null then
    update participants set user_id = new.id
    where lower(email) = lower(new.email) and user_id is null;
  end if;
  return new;
end $$;

create or replace trigger on_auth_user_created
  after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public._link_new_user();

-- Correcting a team's email moves the franchise to the new login instead of leaving the old one in.
create or replace function public.admin_upsert_participant(p_franchise text, p_display_name text, p_email text,
                                                           p_is_admin boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  pid   uuid;
begin
  update participants set user_id = null
  where franchise_code = p_franchise and email is distinct from lower(p_email);

  insert into participants (franchise_code, display_name, email, is_admin, purse_lakh)
  values (p_franchise, p_display_name, lower(p_email), p_is_admin, (_settings()).starting_purse_lakh)
  on conflict (franchise_code) do update
    set display_name = excluded.display_name, email = excluded.email, is_admin = excluded.is_admin
  returning id into pid;
  update participants p set user_id = u.id
  from auth.users u
  where p.id = pid and p.user_id is null and lower(u.email) = lower(p_email)
    and u.email_confirmed_at is not null;
  return pid;
end $$;

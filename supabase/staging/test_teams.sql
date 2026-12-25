-- Test teams for staging and CI. NEVER run against production (scripts/test_teams.sh refuses).
-- Fills Game 1 with teams; CSK also owns the platform, so it sees every game.
-- Creates or repairs one sign-in per franchise (<code>@ipl2027.test) with the password in the
-- TEST_PASSWORD environment variable, links it to the franchise, and makes auction sets if there
-- are none yet. Safe to run again: an auction in progress is left alone.
\set ON_ERROR_STOP on
\getenv pw TEST_PASSWORD

begin;

-- DC and MI don't play this year. If they are still here, this database only holds practice data
-- from before that change, so clear it once along with them.
select exists (select 1 from public.participants where email in ('dc@ipl2027.test', 'mi@ipl2027.test')) as old_teams \gset
\if :old_teams
  delete from public.auction_sets where true;
  delete from public.chat_messages where true;
  delete from public.ownerships where true;
  delete from public.purse_ledger where true;
  delete from public.participants where email in ('dc@ipl2027.test', 'mi@ipl2027.test');
  delete from auth.users where email in ('dc@ipl2027.test', 'mi@ipl2027.test');
  update public.participants set purse_lakh = 12000, rtm_cards = 0 where true;
\endif

insert into public.participants (game_id, franchise_code, display_name, email, is_admin)
select 1, code, code || ' owner', lower(code) || '@ipl2027.test', code in ('CSK', 'SRH')
from public.franchises where code not in ('DC', 'MI')
on conflict (game_id, franchise_code) do update
  set display_name = excluded.display_name, email = excluded.email, is_admin = excluded.is_admin, rtm_cards = 0
  where participants.email is null and participants.user_id is null;
insert into public.platform_owners (email) values ('csk@ipl2027.test') on conflict do nothing;
update public.participants set is_admin = franchise_code in ('CSK', 'SRH') where email like '%@ipl2027.test' and game_id = 1;

-- The empty strings are required: Supabase Auth cannot read nulls in these columns.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
       lower(f.code) || '@ipl2027.test', extensions.crypt(:'pw', extensions.gen_salt('bf', 10)), now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from public.franchises f
where f.code not in ('DC', 'MI') and not exists (select 1 from auth.users u where u.email = lower(f.code) || '@ipl2027.test');

insert into auth.identities (provider_id, user_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select u.id::text, u.id, 'email',
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now()
from auth.users u
where u.email like '%@ipl2027.test'
  and not exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'email');

update auth.users set encrypted_password = extensions.crypt(:'pw', extensions.gen_salt('bf', 10)), updated_at = now()
where email like '%@ipl2027.test';

update public.participants p set user_id = u.id
from auth.users u
where u.email = p.email and p.game_id = 1 and u.email like '%@ipl2027.test' and p.user_id is distinct from u.id;
update public.platform_owners o set user_id = u.id
from auth.users u where u.email = o.email and u.email like '%@ipl2027.test' and o.user_id is distinct from u.id;

-- Something to auction, so the room can be tried straight away.
select set_config('request.jwt.claim.sub', user_id::text, true) as acting_admin
from public.participants where game_id = 1 and email = 'csk@ipl2027.test' \gset
select case when exists (select 1 from public.auction_sets where game_id = 1) or exists (select 1 from public.ownerships where game_id = 1)
                 or :'acting_admin' = '' then 0
            else public.admin_build_sets(26) end as lots_made;

commit;

select count(*) as linked_test_teams from public.participants p join auth.users u on u.id = p.user_id
where p.game_id = 1 and u.email like '%@ipl2027.test';

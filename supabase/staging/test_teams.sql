-- Test teams for staging and CI. NEVER run against production (scripts/test_teams.sh refuses).
-- Creates or repairs one sign-in per franchise (<code>@ipl2027.test) with the password in the
-- TEST_PASSWORD environment variable, links it to the franchise, and makes auction sets if there
-- are none yet. Safe to run again: an auction in progress is left alone.
\set ON_ERROR_STOP on
\getenv pw TEST_PASSWORD

begin;

insert into public.participants (franchise_code, display_name, email, is_admin)
select code, code || ' owner', lower(code) || '@ipl2027.test', code in ('CSK', 'MI')
from public.franchises
on conflict (franchise_code) do nothing;

-- The empty strings are required: Supabase Auth cannot read nulls in these columns.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
       lower(f.code) || '@ipl2027.test', extensions.crypt(:'pw', extensions.gen_salt('bf', 10)), now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from public.franchises f
where not exists (select 1 from auth.users u where u.email = lower(f.code) || '@ipl2027.test');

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
where u.email = p.email and u.email like '%@ipl2027.test' and p.user_id is distinct from u.id;

-- Something to auction, so the room can be tried straight away.
select set_config('request.jwt.claim.sub', user_id::text, true) as acting_admin
from public.participants where is_admin and email like '%@ipl2027.test' limit 1 \gset
select case when exists (select 1 from public.auction_sets) or :'acting_admin' = '' then 0
            else public.admin_build_sets(26) end as lots_made;

commit;

select count(*) as linked_test_teams from public.participants p join auth.users u on u.id = p.user_id
where u.email like '%@ipl2027.test';

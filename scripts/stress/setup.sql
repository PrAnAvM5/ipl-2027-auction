-- Staging only: ten bot logins and two games for scripts/stress/run.ts. Refused where the test teams don't exist.
\set ON_ERROR_STOP on
\getenv pw BOT_PASSWORD
begin;
do $$ begin
  if not exists (select 1 from auth.users where email = 'csk@ipl2027.test') then raise exception 'This is not staging.'; end if;
end $$;
update public.games set name = 'Bot game' where name in ('Finished bot game', 'Game by bots'); -- the one from last time goes too
\ir cleanup.sql
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', lower(code) || '@bots.ipl2027.test',
       extensions.crypt(:'pw', extensions.gen_salt('bf', 6)), now(), '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from public.franchises;
insert into auth.identities (provider_id, user_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select id::text, id, 'email', jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now()
from auth.users where email like '%@bots.ipl2027.test';
select set_config('request.jwt.claim.sub', (select id::text from auth.users where email = 'csk@ipl2027.test'), true) as owner \gset
select public.owner_create_game('Stress test', 'violet') as stress, public.owner_create_game('Bot game', 'green') as bots \gset
update public.participants p set user_id = u.id, display_name = 'Bot ' || p.franchise_code, is_admin = p.franchise_code = 'CSK'
from auth.users u where p.game_id in (:stress, :bots) and u.email = lower(p.franchise_code) || '@bots.ipl2027.test';
commit;
select json_build_object('stress', :stress, 'bots', :bots);

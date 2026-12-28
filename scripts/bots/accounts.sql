-- Staging only: ten bot logins for the games of the bots page. They stay; only the password is new for every run.
\set ON_ERROR_STOP on
\getenv pw BOT_PASSWORD
begin;
do $$ begin if not public._staging() then raise exception 'This is not staging.'; end if; end $$;
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                        created_at, updated_at, confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', x.email, '', now(),
       '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
from (select lower(code) || '@robots.ipl2027.test' email from public.franchises) x where not exists (select 1 from auth.users u where u.email = x.email);
insert into auth.identities (provider_id, user_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
select id::text, id, 'email', jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true), now(), now(), now()
from auth.users u where email like '%@robots.ipl2027.test' and not exists (select 1 from auth.identities i where i.user_id = u.id);
update auth.users set encrypted_password = extensions.crypt(:'pw', extensions.gen_salt('bf', 6)) where email like '%@robots.ipl2027.test';
commit;

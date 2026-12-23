-- Run once per environment (staging, prod) in the Supabase SQL editor, after the first deploy.
-- Makes one person the platform owner: they see and manage every game. Everything else is done in the app.
-- Replace the address before running. It must be the Gmail you sign in with.
insert into public.platform_owners (email, user_id)
values (lower('you@example.com'), (select id from auth.users where lower(email) = lower('you@example.com')))
on conflict (email) do update set user_id = excluded.user_id;

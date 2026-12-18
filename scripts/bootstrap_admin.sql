-- Run once per environment (staging, prod) in the Supabase SQL editor, after
-- the first deploy. Creates the first admin; everything else is done in the app.
-- Replace the three values before running.
insert into public.participants (franchise_code, display_name, email, is_admin)
values ('XXX', 'Your name', 'you@example.com', true)
on conflict (franchise_code) do update set email = excluded.email, is_admin = true;

-- Local development only (supabase db reset). Creates the 10 participants with
-- demo emails; log in at http://127.0.0.1:3000 with any of them and read the
-- magic link in the local mail inbox (http://127.0.0.1:54324). CSK is the admin.
insert into public.participants (franchise_code, display_name, email, is_admin)
select code, code || ' owner', lower(code) || '@ipl2027.local', code = 'CSK'
from public.franchises;

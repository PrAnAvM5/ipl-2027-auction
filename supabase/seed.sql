-- Local development only (supabase db reset). Creates the 10 participants with
-- test emails (<code>@ipl2027.test). With STAGING_TEST_PASSWORD set and the
-- accounts created (npm run e2e:accounts), sign in as any team. CSK and MI are admins.
insert into public.participants (franchise_code, display_name, email, is_admin)
select code, code || ' owner', lower(code) || '@ipl2027.test', code in ('CSK', 'MI')
from public.franchises;

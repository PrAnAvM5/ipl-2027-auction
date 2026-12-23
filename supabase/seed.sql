-- Local development only (supabase db reset). Creates the 10 participants with
-- test emails (<code>@ipl2027.test). Run scripts/test_teams.sh and set
-- STAGING_TEST_PASSWORD to the same password to sign in as any team. CSK and SRH are admins.
insert into public.participants (game_id, franchise_code, display_name, email, is_admin)
select 1, code, code || ' owner', lower(code) || '@ipl2027.test', code in ('CSK', 'SRH')
from public.franchises where code not in ('DC', 'MI');

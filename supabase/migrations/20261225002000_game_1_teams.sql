-- Game 1's teams only existed where the test teams are made (staging and CI). A new database, like
-- production, gets its eight empty teams here. Databases that already have them are left alone.
do $$
begin
  if not exists (select 1 from public.participants where game_id = 1) then
    perform public._default_teams(1);
    delete from public.participants where game_id = 1 and franchise_code in ('DC', 'MI');
  end if;
end $$;

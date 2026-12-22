-- League rule (2026-12-22): teams may spend their whole purse at any point. No money is held
-- back for the 18-player minimum; a team that ends the auction below it is disqualified instead.

create or replace function public._eligibility(p_participant uuid, p_player int, p_amount int) returns text
language plpgsql stable set search_path = public as $$
declare
  s game_settings := _settings();
begin
  if _squad_count(p_participant) >= s.max_squad then
    return 'squad_full';
  end if;
  if (select is_overseas from players where id = p_player)
     and _overseas_count(p_participant) >= s.max_overseas then
    return 'overseas_full';
  end if;
  if p_amount > (select purse_lakh from participants where id = p_participant) then
    return 'insufficient_purse';
  end if;
  return null;
end $$;

create or replace view public.squad_summary with (security_invoker = true) as
select p.id as participant_id, p.display_name, p.franchise_code, p.purse_lakh, p.rtm_cards,
       count(o.id)::int as squad_count,
       count(o.id) filter (where pl.is_overseas)::int as overseas_count,
       (s.max_squad - count(o.id))::int as slots_left,
       (s.max_overseas - count(o.id) filter (where pl.is_overseas))::int as overseas_left,
       -- The whole purse; kept as its own column so the app never has to know the rule.
       greatest(0, p.purse_lakh)::int as max_bid_lakh
from participants p
cross join game_settings s
left join ownerships o on o.participant_id = p.id and o.valid_to is null
left join players pl on pl.id = o.player_id
group by p.id, s.max_squad, s.max_overseas, s.min_squad, s.base_uncapped_lakh;

-- The recap's stickers show a player's IPL team on his photo, like everywhere else. The buyer is named below it.
create or replace function public.auction_recap() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me participants := _me();
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('player', pl.name, 'role', pl.role, 'ipl_team', pl.ipl_team, 'is_overseas', pl.is_overseas,
            'participant_id', o.participant_id, 'price_lakh', o.price_lakh, 'via', o.acquired_via) order by o.price_lakh desc, pl.name), '[]')
          from ownerships o join players pl on pl.id = o.player_id
          where o.acquired_via in ('retained', 'marquee', 'auction', 'rtm'));
end $$;

-- Finishing the auction works at any moment, also with a player up or paused. Until now the button disappeared then, and
-- a game that was opened again by mistake looked stuck: no trades, and nobody unsold.
create or replace function public.admin_finish_auction() returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  up    lots;
begin
  perform 1 from auction_state for update;
  if not _auction_begun() then raise exception 'nothing_auctioned'; end if;
  select * into up from lots where status in ('live', 'paused', 'rtm_offer', 'rtm_raise', 'rtm_decide') for update;
  if found then
    -- As if he was never up: his bids don't count, and he is unsold like everyone still waiting.
    update bids set undone_at = clock_timestamp() where lot_id = up.id and undone_at is null;
    update auction_events set undone_at = clock_timestamp(), undone_by = _uid() where lot_id = up.id and undone_at is null
      and id >= (select max(id) from auction_events where lot_id = up.id and kind = 'start' and undone_at is null);
    update lots set status = 'queued', current_lakh = null, leader_id = null, rtm_holder_id = null, deadline = null,
                    paused_from = null, paused_remaining_ms = null, version = version + 1, updated_at = now() where id = up.id;
  end if;
  -- If he was the very first and nobody has bought anything, the auction simply hasn't begun.
  update auction_state set open_room = null, current_lot_id = null, finished = _auction_begun() where true;
end $$;

-- Phones also hear it when the auction is finished while no part of it was open.
drop trigger broadcast_room on public.auction_state;
create trigger broadcast_room after update of open_room, finished on public.auction_state
  for each row when (old.open_room is distinct from new.open_room or old.finished is distinct from new.finished) execute function public._broadcast_room();

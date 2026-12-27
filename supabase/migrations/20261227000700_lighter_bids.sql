-- Every phone read the whole auction screen again after every bid: ten reads for one bid. Now the live message about a
-- bid carries all that changes on the screen, so phones only read again when a player comes up, is sold, or is paused.
create or replace function public._lot_json(l public.lots) returns jsonb
language sql stable set search_path = public as $$
  select to_jsonb(l) || jsonb_build_object(
    'server_now', floor(extract(epoch from clock_timestamp()) * 1000),
    'bids', (select coalesce(jsonb_agg(b order by b.id desc), '[]')
             from (select id, participant_id, amount_lakh from bids where lot_id = l.id and undone_at is null order by id desc limit 4) b),
    'undo', (select jsonb_build_object('event_id', id, 'kind', kind) from auction_events
             where game_id = l.game_id and undone_at is null order by id desc limit 1))
$$;
create index lots_by_set on public.lots (set_id);
create index lots_by_game on public.lots (game_id, status);
create index auction_sets_by_game on public.auction_sets (game_id, room);
create index purse_ledger_by_team on public.purse_ledger (participant_id);

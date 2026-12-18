-- Security: every logged-in participant can read everything (squads and purses
-- are public within the game); nobody writes to tables directly. All writes go
-- through the security-definer functions, which enforce the rules.

do $$
declare t text;
begin
  foreach t in array array['game_settings', 'franchises', 'participants', 'players', 'ownerships',
                           'purse_ledger', 'auction_sets', 'lots', 'auction_state', 'auction_events',
                           'bids', 'chat_messages']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "participants read" on public.%I for select to authenticated using (true)', t);
  end loop;
end $$;

grant select on public.auction_pool, public.squad_summary, public.current_squads to authenticated;
revoke all on public.auction_pool, public.squad_summary, public.current_squads from anon;

-- Functions: helpers are private; only the game's actions are callable.
revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function
  public.place_bid(int, int), public.tick(int),
  public.rtm_respond(boolean), public.rtm_raise(int), public.rtm_decide(boolean),
  public.host_start_lot(int), public.host_pause(), public.host_resume(), public.host_set_timer(int),
  public.host_hammer(), public.admin_undo_last(), public.send_chat(text),
  public.admin_set_phase(text), public.admin_upsert_participant(text, text, text, boolean),
  public.admin_set_rtm_cards(uuid, int), public.admin_adjust_purse(uuid, int, text),
  public.admin_assign_player(int, uuid, int, public.acquisition), public.admin_release_player(int, boolean),
  public.admin_record_retentions(uuid, int[]), public.retention_cost_lakh(int, int),
  public.admin_build_sets(int, text), public.admin_add_unsold_set(text)
to authenticated;

-- Realtime: changes are pushed from the database to one private channel,
-- 'auction', using Supabase "broadcast from database". One message per change,
-- carrying the full new row, so screens update without a follow-up query.

create function public._broadcast_lot() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(_lot_json(new), 'lot', 'auction', true);
  return null;
end $$;

create trigger broadcast_lot after insert or update on public.lots
  for each row execute function public._broadcast_lot();

create function public._broadcast_chat() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform realtime.send(
    to_jsonb(new) || jsonb_build_object(
      'display_name', (select display_name from participants where id = new.participant_id),
      'franchise_code', (select franchise_code from participants where id = new.participant_id)),
    'chat', 'auction', true);
  return null;
end $$;

create trigger broadcast_chat after insert on public.chat_messages
  for each row execute function public._broadcast_chat();

-- Squad and purse totals for the affected team, whenever ownership or purse changes.
create function public._broadcast_squad() returns trigger
language plpgsql security definer set search_path = public as $$
declare pid uuid;
begin
  if tg_table_name = 'participants' then
    pid := new.id;
  elsif tg_op = 'DELETE' then
    pid := old.participant_id;
  else
    pid := new.participant_id;
  end if;
  perform realtime.send(to_jsonb(ss), 'squad', 'auction', true)
  from squad_summary ss where ss.participant_id = pid;
  return null;
end $$;

create trigger broadcast_squad_ownership after insert or update or delete on public.ownerships
  for each row execute function public._broadcast_squad();
create trigger broadcast_squad_purse after update of purse_lakh, rtm_cards on public.participants
  for each row execute function public._broadcast_squad();

create policy "participants listen to the auction channel" on realtime.messages
  for select to authenticated
  using (realtime.topic() = 'auction'
         and exists (select 1 from public.participants where user_id = auth.uid()));

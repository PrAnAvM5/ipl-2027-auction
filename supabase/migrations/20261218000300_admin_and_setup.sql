-- Setup, retention, admin corrections and auction-set building.

-- Linking logins to participants: the admin adds each participant's email;
-- the first magic-link login with that email claims the participant row.
create function public._link_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update participants set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public._link_new_user();

create function public.admin_set_phase(p_phase text) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update game_settings set phase = p_phase;
end $$;

create function public.admin_upsert_participant(p_franchise text, p_display_name text, p_email text,
                                                p_is_admin boolean default false) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  pid   uuid;
begin
  insert into participants (franchise_code, display_name, email, is_admin, purse_lakh)
  values (p_franchise, p_display_name, lower(p_email), p_is_admin, (_settings()).starting_purse_lakh)
  on conflict (franchise_code) do update
    set display_name = excluded.display_name, email = excluded.email, is_admin = excluded.is_admin
  returning id into pid;
  update participants p set user_id = u.id
  from auth.users u where p.id = pid and p.user_id is null and lower(u.email) = lower(p_email);
  return pid;
end $$;

create function public.admin_set_rtm_cards(p_participant uuid, p_cards int) returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  update participants set rtm_cards = p_cards where id = p_participant;
  if not found then raise exception 'participant_not_found'; end if;
end $$;

create function public.admin_adjust_purse(p_participant uuid, p_delta_lakh int, p_reason text) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  purse int;
begin
  perform _apply_purse(p_participant, p_delta_lakh, 'admin: ' || p_reason);
  select purse_lakh into purse from participants where id = p_participant;
  return purse;
end $$;

-- Gives a player to a team outside the live auction (marquee results, RTM'd
-- players, informal fixes). Charges the price to the team's purse.
create function public.admin_assign_player(p_player int, p_participant uuid, p_price_lakh int,
                                           p_via public.acquisition default 'admin') returns void
language plpgsql security definer set search_path = public as $$
declare admin participants := _require_admin();
begin
  if exists (select 1 from ownerships where player_id = p_player and valid_to is null) then
    raise exception 'player_already_owned';
  end if;
  if exists (select 1 from lots where player_id = p_player and status not in ('queued', 'sold', 'unsold')) then
    raise exception 'player_on_block';
  end if;
  -- A player handed out by the admin leaves any queued lot.
  delete from lots where player_id = p_player and status = 'queued';
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
  values (p_player, p_participant, p_price_lakh, p_via);
  perform _apply_purse(p_participant, -p_price_lakh, 'admin assign (' || p_via || ')', p_player);
end $$;

-- Ends a player's current ownership; optionally refunds the recorded price.
create function public.admin_release_player(p_player int, p_refund boolean default true) returns void
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  o     ownerships;
begin
  update ownerships set valid_to = now()
  where player_id = p_player and valid_to is null returning * into o;
  if not found then raise exception 'player_not_owned'; end if;
  if p_refund then
    perform _apply_purse(o.participant_id, o.price_lakh, 'admin release', p_player);
  end if;
end $$;

-- League retention pricing: capped retentions cost 18, 14, 11, 18, 14 Cr in order;
-- each uncapped retention costs 4 Cr. Max 5 capped, 2 uncapped, 6 in total,
-- all from the participant's own IPL franchise.
create function public.retention_cost_lakh(p_capped int, p_uncapped int) returns int
language sql immutable as $$
  select coalesce((select sum(x) from unnest((array[1800, 1400, 1100, 1800, 1400])[1:p_capped]) x), 0)::int
         + 400 * p_uncapped
$$;

create function public.admin_record_retentions(p_participant uuid, p_players int[]) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin      participants := _require_admin();
  me         participants;
  pl         players;
  n_capped   int := 0;
  n_uncapped int := 0;
  price      int;
  total      int := 0;
  pid        int;
begin
  select * into me from participants where id = p_participant;
  if not found then raise exception 'participant_not_found'; end if;
  if exists (select 1 from ownerships where participant_id = p_participant
             and acquired_via = 'retained' and valid_to is null) then
    raise exception 'retentions_already_recorded';
  end if;
  if coalesce(array_length(p_players, 1), 0) > 6 then raise exception 'too_many_retentions'; end if;

  foreach pid in array coalesce(p_players, '{}') loop
    select * into pl from players where id = pid;
    if not found then raise exception 'player_not_found'; end if;
    if pl.ipl_team <> me.franchise_code then raise exception 'not_from_own_franchise'; end if;
    if pl.is_capped then
      n_capped := n_capped + 1;
      if n_capped > 5 then raise exception 'too_many_capped'; end if;
      price := (array[1800, 1400, 1100, 1800, 1400])[n_capped];
    else
      n_uncapped := n_uncapped + 1;
      if n_uncapped > 2 then raise exception 'too_many_uncapped'; end if;
      price := 400;
    end if;
    if exists (select 1 from ownerships where player_id = pid and valid_to is null) then
      raise exception 'player_already_owned';
    end if;
    insert into ownerships (player_id, participant_id, price_lakh, acquired_via)
    values (pid, p_participant, price, 'retained');
    perform _apply_purse(p_participant, -price, 'retention', pid);
    total := total + price;
  end loop;
  return total;
end $$;

-- Players who can still be auctioned: not owned, not in the marquee set.
create view public.auction_pool with (security_invoker = true) as
select pl.*
from players pl
where not pl.is_marquee
  and not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null);

-- Splits the pool into random sets of p_set_size players. Pass a seed to get
-- the same order again. Only allowed before the first lot has started.
create function public.admin_build_sets(p_set_size int, p_seed text default null) returns int
language plpgsql security definer set search_path = public as $$
declare
  admin participants := _require_admin();
  s     game_settings := _settings();
  n     int;
  i     int := 0;
  set_id int;
  r     record;
begin
  if p_set_size < 1 then raise exception 'invalid_set_size'; end if;
  if exists (select 1 from lots where status <> 'queued') then
    raise exception 'auction_already_started';
  end if;
  delete from auction_sets;
  for r in
    select ap.id, ap.is_capped,
           row_number() over (order by case when p_seed is null then random()::text
                                            else md5(p_seed || ap.id::text) end) - 1 as rn
    from auction_pool ap
    order by rn
  loop
    if r.rn % p_set_size = 0 then
      i := i + 1;
      insert into auction_sets (ordinal, name) values (i, 'Set ' || i) returning id into set_id;
    end if;
    insert into lots (set_id, ordinal, player_id, base_lakh)
    values (set_id, (r.rn % p_set_size) + 1, r.id,
            case when r.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end);
  end loop;
  select count(*) into n from lots;
  return n;
end $$;

-- IPL-style accelerated round: puts every currently unsold, unowned player
-- into a new set at the end.
create function public.admin_add_unsold_set(p_name text default 'Accelerated round') returns int
language plpgsql security definer set search_path = public as $$
declare
  admin  participants := _require_admin();
  s      game_settings := _settings();
  set_id int;
  n      int;
begin
  insert into auction_sets (ordinal, name)
  values ((select coalesce(max(ordinal), 0) + 1 from auction_sets), p_name)
  returning id into set_id;
  insert into lots (set_id, ordinal, player_id, base_lakh)
  select set_id, row_number() over (order by random()), pl.id,
         case when pl.is_capped then s.base_capped_lakh else s.base_uncapped_lakh end
  from players pl
  where exists (select 1 from lots l where l.player_id = pl.id and l.status = 'unsold')
    and not exists (select 1 from lots l where l.player_id = pl.id and l.status not in ('sold', 'unsold'))
    and not exists (select 1 from ownerships o where o.player_id = pl.id and o.valid_to is null);
  get diagnostics n = row_count;
  if n = 0 then
    delete from auction_sets where id = set_id;
  end if;
  return n;
end $$;

-- Read models for the UI ---------------------------------------------------------

create view public.squad_summary with (security_invoker = true) as
select p.id as participant_id, p.display_name, p.franchise_code, p.purse_lakh, p.rtm_cards,
       count(o.id)::int as squad_count,
       count(o.id) filter (where pl.is_overseas)::int as overseas_count,
       (s.max_squad - count(o.id))::int as slots_left,
       (s.max_overseas - count(o.id) filter (where pl.is_overseas))::int as overseas_left,
       -- Highest bid this team can make right now while keeping enough for a minimum squad.
       greatest(0, p.purse_lakh - greatest(0, s.min_squad - (count(o.id) + 1)) * s.base_uncapped_lakh)::int
         as max_bid_lakh
from participants p
cross join game_settings s
left join ownerships o on o.participant_id = p.id and o.valid_to is null
left join players pl on pl.id = o.player_id
group by p.id, s.max_squad, s.max_overseas, s.min_squad, s.base_uncapped_lakh;

create view public.current_squads with (security_invoker = true) as
select o.participant_id, o.player_id, pl.name, pl.ipl_team, pl.role, pl.is_overseas, pl.is_capped,
       o.price_lakh, o.acquired_via, o.valid_from
from ownerships o join players pl on pl.id = o.player_id
where o.valid_to is null;

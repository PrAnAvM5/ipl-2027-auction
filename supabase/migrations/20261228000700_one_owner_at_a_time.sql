-- Found by the bots. A traded player still counts for his old team until Monday. When his new team lost him before that,
-- because of an injury or because it went out, another team could take him from that very moment, and his points counted
-- for two teams until Monday. Now he starts for the third team when the first one is done with him.
create function public._free_from(p_player int) returns timestamptz
language sql stable set search_path = public as $$ select max(valid_to) from ownerships where player_id = p_player $$;
CREATE OR REPLACE FUNCTION public.admin_decide_replacement(p_id integer, p_approve boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  r     replacements := _lock_replacement(p_id);
  o     ownerships;
  nid   bigint;
  t     record;
begin
  if r.status <> 'open' then raise exception 'already_changed'; end if;
  if not coalesce(p_approve, false) then
    update replacements set status = 'declined', decided_at = clock_timestamp(), decided_by = _uid() where id = r.id;
    return;
  end if;
  perform _check_replacement(r.participant_id, r.out_id, r.in_id);
  select * into o from ownerships where player_id = r.out_id and valid_to is null for update;
  update ownerships set valid_to = greatest(o.valid_from, now()) where id = o.id;
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
  values (r.in_id, r.participant_id, o.price_lakh, 'replacement', greatest(o.valid_from, now(), _free_from(r.in_id))) returning id into nid;
  update replacements set status = 'approved', decided_at = clock_timestamp(), decided_by = _uid(), new_row = nid where id = r.id;
  for t in update trades x set status = 'ended', answered_at = clock_timestamp()
           where x.status = 'open' and exists (select 1 from trade_players tp where tp.trade_id = x.id and tp.player_id = r.out_id) returning x.id loop
    insert into trade_log (trade_id, what) values (t.id, 'ended');
  end loop;
end $$;
CREATE OR REPLACE FUNCTION public.admin_reverse_replacement(p_id integer)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path = public
AS $$
declare
  admin participants := _require_admin();
  r     replacements := _lock_replacement(p_id);
  o     ownerships;
begin
  if r.status <> 'approved' then raise exception 'already_changed'; end if;
  select * into o from ownerships where id = r.new_row for update;
  if not found or o.valid_to is not null then raise exception 'player_moved_on' using detail = (select name from players where id = r.in_id); end if;
  if exists (select 1 from ownerships where player_id = r.out_id and valid_to is null) then raise exception 'player_taken' using detail = (select name from players where id = r.out_id); end if;
  update ownerships set valid_to = greatest(o.valid_from, now()) where id = o.id;
  insert into ownerships (player_id, participant_id, price_lakh, acquired_via, valid_from)
  values (r.out_id, r.participant_id, o.price_lakh, 'replacement', greatest(o.valid_from, now(), _free_from(r.out_id)));
  perform _check_home(r.participant_id);
  update replacements set status = 'reversed', reversed_at = clock_timestamp(), reversed_by = _uid() where id = r.id;
end $$;
grant create on schema public to game_rules;
alter function public._free_from(int) owner to game_rules;
revoke create on schema public from game_rules;
revoke execute on function public._free_from(int) from public, anon, authenticated;

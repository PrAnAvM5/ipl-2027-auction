-- Match scores reach the live site through the site itself. Each deploy makes a new random key, keeps only its
-- fingerprint here and gives the key to the site. The key can read the player list and store scores, nothing else.

create table public.score_keys (
  hash       text primary key,
  created_at timestamptz not null default clock_timestamp()
);
alter table public.score_keys enable row level security;
revoke all on public.score_keys from anon, authenticated;

-- Run by the deploy. The last few keys stay valid, so going back to an earlier deployment keeps working.
create function public._add_score_key(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(p_key) < 32 then raise exception 'short_key'; end if;
  insert into score_keys (hash) values (encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) on conflict do nothing;
  delete from score_keys where hash not in (select hash from score_keys order by created_at desc limit 5);
end $$;

create function public._require_score_key(p_key text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from score_keys where hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'wrong_key' using errcode = '42501';
  end if;
end $$;

create function public.scores_players(p_key text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_score_key(p_key);
  return (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'ipl_team', ipl_team, 'cricsheet_id', cricsheet_id)) from players);
end $$;

create function public.scores_import(p_key text, p jsonb) returns int
language plpgsql security definer set search_path = public as $$
begin
  perform _require_score_key(p_key);
  return _import_matches(p);
end $$;

revoke execute on function public._add_score_key(text), public._require_score_key(text) from public, anon, authenticated;
revoke execute on function public.scores_players(text), public.scores_import(text, jsonb) from public, authenticated;
grant execute on function public.scores_players(text), public.scores_import(text, jsonb) to anon;

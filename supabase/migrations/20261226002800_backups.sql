-- A nightly copy of everything a league can't do without. The free plan keeps none.
-- The site asks for the copy with a key of its own and encrypts it for the platform owner before it leaves the site.

-- Two kinds of deploy keys now: one stores scores, the other reads the backup. Neither can do the other's work.
alter table public.score_keys add column kind text not null default 'scores' check (kind in ('scores', 'backup'));
create function public._add_backup_key(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(p_key) < 32 then raise exception 'short_key'; end if;
  insert into score_keys (hash, kind) values (encode(sha256(convert_to(p_key, 'UTF8')), 'hex'), 'backup') on conflict do nothing;
  delete from score_keys where kind = 'backup' and hash not in (select hash from score_keys where kind = 'backup' order by created_at desc limit 5);
end $$;
create or replace function public._add_score_key(p_key text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if char_length(p_key) < 32 then raise exception 'short_key'; end if;
  insert into score_keys (hash) values (encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) on conflict do nothing;
  delete from score_keys where kind = 'scores' and hash not in (select hash from score_keys where kind = 'scores' order by created_at desc limit 5);
end $$;
create or replace function public._require_score_key(p_key text) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from score_keys where kind = 'scores' and hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'wrong_key' using errcode = '42501';
  end if;
end $$;

-- The public half locks backups. The private half is stored only locked itself, with a code that never leaves the
-- owner's browser.
create table public.backup_settings (
  id      boolean primary key default true check (id),
  lock    jsonb not null,
  set_at  timestamptz not null default clock_timestamp(),
  last_at timestamptz
);
alter table public.backup_settings enable row level security;
revoke all on public.backup_settings from anon, authenticated;

create function public.backup_status() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  perform _require_owner();
  return coalesce((select jsonb_build_object('lock', lock, 'set_at', set_at, 'last_at', last_at) from backup_settings), '{}');
end $$;
create function public.owner_set_backup_lock(p_lock jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _require_owner();
  if p_lock is null or p_lock #>> '{publicKey,n}' is null or p_lock ->> 'locked' is null or p_lock ->> 'salt' is null or p_lock ->> 'iv' is null
     or (p_lock -> 'publicKey') ? 'd' then raise exception 'invalid_lock'; end if;
  insert into backup_settings (lock) values (p_lock) on conflict (id) do update set lock = excluded.lock, set_at = clock_timestamp(), last_at = null;
end $$;

-- What a backup leaves out: private chats, because they are promised to be gone after 30 days, and the deploy keys.
create function public._backup_tables() returns setof text language sql stable set search_path = public as $$
  select relname::text from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
    and relname not in ('team_messages', 'team_reads', 'score_keys') order by 1
$$;
create function public.backup_export(p_key text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t   text;
  j   jsonb;
  out jsonb := '{}';
begin
  if not exists (select 1 from score_keys where kind = 'backup' and hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then
    raise exception 'wrong_key' using errcode = '42501';
  end if;
  if not exists (select 1 from backup_settings) then return null; end if;
  for t in select _backup_tables() loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from public.%I x', t) into j;
    out := out || jsonb_build_object(t, j);
  end loop;
  update backup_settings set last_at = clock_timestamp() where id;
  return jsonb_build_object('lock', (select lock from backup_settings), 'data', jsonb_build_object('made_at', now(), 'tables', out));
end $$;

-- Puts a backup back over everything there is. Only the database owner can run it (Actions > Restore a backup).
-- Sign-ins aren't in a backup: people sign in with Google again, and their confirmed email gives them their team.
create function public._restore_backup(p jsonb) returns text
language plpgsql set search_path = public as $$
declare
  t    text;
  c    record;
  cols text;
  n    int;
  total int := 0;
  seq  text;
begin
  if jsonb_typeof(p -> 'tables') is distinct from 'object' or p -> 'tables' -> 'participants' is null then raise exception 'not_a_backup'; end if;
  -- No rules or checks while the tables are half filled. Supabase lets us switch that only outside a function,
  -- so scripts/backup/restore.ts does it, in the same all-or-nothing step.
  if current_setting('session_replication_role') <> 'replica' then raise exception 'use_the_restore_script'; end if;
  delete from team_messages where true;
  delete from team_reads where true;
  for t in select _backup_tables() loop
    if p -> 'tables' ? t then execute format('delete from public.%I where true', t); end if;
  end loop;
  for t in select _backup_tables() loop
    continue when not (p -> 'tables' ? t) or jsonb_array_length(p -> 'tables' -> t) = 0;
    -- Only columns the backup knows, so one from an older version still fits.
    select string_agg(quote_ident(a.attname), ', ') into cols from pg_attribute a
      where a.attrelid = format('public.%I', t)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and (p -> 'tables' -> t -> 0) ? a.attname;
    execute format('insert into public.%1$I (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, cols) using p -> 'tables' -> t;
    get diagnostics n = row_count;
    total := total + n;
    for c in select attname from pg_attribute where attrelid = format('public.%I', t)::regclass and attnum > 0 and not attisdropped loop
      seq := pg_get_serial_sequence(format('public.%I', t), c.attname);
      if seq is not null then execute format('select setval(%L, greatest(1, (select coalesce(max(%I), 1) from public.%I)))', seq, c.attname, t); end if;
    end loop;
  end loop;
  update participants set user_id = null where user_id is not null and not exists (select 1 from auth.users u where u.id = user_id);
  update platform_owners set user_id = null where user_id is not null and not exists (select 1 from auth.users u where u.id = user_id);
  delete from app_reviews where not exists (select 1 from auth.users u where u.id = user_id);
  delete from join_requests where not exists (select 1 from auth.users u where u.id = user_id);
  update participants x set user_id = u.id from auth.users u where x.user_id is null and x.email is not null and lower(u.email) = lower(x.email) and u.email_confirmed_at is not null;
  update platform_owners x set user_id = u.id from auth.users u where x.user_id is null and lower(u.email) = lower(x.email) and u.email_confirmed_at is not null;
  return total || ' rows from ' || (p ->> 'made_at');
end $$;

revoke execute on function public._add_backup_key(text), public._backup_tables(), public._restore_backup(jsonb) from public, anon, authenticated;
revoke execute on function public.backup_status(), public.owner_set_backup_lock(jsonb) from public, anon;
grant execute on function public.backup_status(), public.owner_set_backup_lock(jsonb) to authenticated;
revoke execute on function public.backup_export(text) from public, authenticated;
grant execute on function public.backup_export(text) to anon;

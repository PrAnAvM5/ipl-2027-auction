-- Minimal stand-ins for the parts of Supabase our migrations use, so the
-- migrations and tests can run on plain Postgres (local and CI unit tests).
-- Never applied to a real Supabase project.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;

create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text unique,
                         email_confirmed_at timestamptz default now());
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
grant usage on schema auth to authenticated, anon;
grant execute on function auth.uid() to authenticated, anon;

create schema realtime;
create table realtime.messages (
  id bigint generated always as identity primary key,
  topic text not null, event text not null, payload jsonb not null, private boolean not null,
  extension text not null default 'broadcast',
  inserted_at timestamptz not null default clock_timestamp()
);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$
  select current_setting('realtime.topic', true)
$$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true)
returns void language sql as $$
  insert into realtime.messages (topic, event, payload, private) values (topic, event, payload, private)
$$;
grant usage on schema realtime to authenticated;
grant select, insert on realtime.messages to authenticated; -- as on Supabase: the policies decide

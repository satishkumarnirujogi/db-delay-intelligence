-- Train alerts (supabase/functions/alerts). Safe to re-run.
-- Stop them with:  select cron.unschedule('alerts');
create table if not exists public.alerts (
  id         uuid primary key,
  created_at timestamptz not null default now(),
  endpoint   text not null,          -- push address of one browser; no name, email or account
  p256dh     text not null,
  auth       text not null,
  lang       text not null,
  kind       text not null check (kind in ('train', 'change', 'arrive')),
  key        text not null,          -- the train, e.g. ICE-782
  eva        bigint not null,        -- the station it is about
  date       date,                   -- once: that day; removed two days later
  days       smallint[],             -- or repeating: 1 = Monday to 7 = Sunday
  next       text,                   -- change: the onward train ...
  "to"       text,                   -- ... and where the traveller gets off
  lead       smallint,               -- arrive: minutes before arrival
  state      jsonb,                  -- what was last said, so nothing is said twice
  check ((date is null) <> (days is null))
);
create index if not exists alerts_endpoint on public.alerts (endpoint);

create table if not exists public.alert_setup (
  only_row boolean primary key default true check (only_row),
  keys     jsonb,                                       -- made by the function on its first call
  run_key  text not null default gen_random_uuid()::text, -- only our own schedule may start a check
  last_run timestamptz not null default 'epoch'
);
insert into public.alert_setup default values on conflict do nothing;

-- Nobody but the function (service_role) may read or write these.
alter table public.alerts enable row level security;
alter table public.alert_setup enable row level security;
do $do$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    revoke all on public.alerts, public.alert_setup from anon, authenticated;
    grant select, insert, update, delete on public.alerts, public.alert_setup to service_role;
  end if;
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'no pg_cron here (CI database): not scheduled';
    return;
  end if;
  perform cron.schedule('alerts', '* * * * *', $$
    select net.http_post(
      url := 'https://cfictjtkdxezatyznkcp.supabase.co/functions/v1/alerts',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-run-key', (select run_key from public.alert_setup)),
      timeout_milliseconds := 30000)
  $$);
end
$do$;

-- Calls the edge function supabase/functions/track every minute. Safe to re-run.
-- Stop it with:  select cron.unschedule('track');
do $do$
begin
  if not exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    raise notice 'no pg_cron here (CI database): skipped';
    return;
  end if;
  create extension if not exists pg_cron;
  create extension if not exists pg_net;

  perform cron.schedule('track', '* * * * *', $$
    select net.http_post(url := 'https://cfictjtkdxezatyznkcp.supabase.co/functions/v1/track', timeout_milliseconds := 30000)
  $$);

  -- pg_cron logs every run and never cleans up: keep two days
  perform cron.schedule('track-log-cleanup', '17 4 * * *', $$
    delete from cron.job_run_details where end_time < now() - interval '2 days'
  $$);
end
$do$;

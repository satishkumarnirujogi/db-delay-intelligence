-- Public bucket for the website's ready-made JSON files (webexport/export.py). Anyone can read it;
-- only the service key can write. Skipped where Supabase Storage doesn't exist (CI's plain Postgres).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('site', 'site', true, 5242880, array['application/json'])
    on conflict (id) do nothing;
  end if;
end $$;

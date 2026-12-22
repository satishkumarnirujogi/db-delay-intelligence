-- Read-only login for the public Streamlit app. It can read the public_app views and nothing else.
-- Step 1: run this whole file in Supabase -> SQL Editor as it is (no edits needed).
-- Step 2: set the password with the separate one-line command at the bottom.
create schema if not exists public_app;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'app_reader') then
    create role app_reader login connection limit 10;   -- no password yet: it can't log in until step 2
  end if;
end $$;

-- Views run with their owner's rights, so app_reader needs no access to marts, ml, ops or staging.
grant usage on schema public_app to app_reader;
grant select on all tables in schema public_app to app_reader;
-- dbt (running as postgres) re-creates the views daily; new views get SELECT automatically.
alter default privileges in schema public_app grant select on tables to app_reader;
alter role app_reader set statement_timeout = '15s';

-- Step 2, as its own query in the SQL Editor (never commit the real password):
--   alter role app_reader password 'your-password-here';
-- Use letters and digits only, so no character can break the quotes.
-- Through the Supabase pooler this user logs in as: app_reader.<project-ref>

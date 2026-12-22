-- Pipeline runs of the last 48 h. Error text is left out (it can contain host names).
select
    job,
    status,
    (started_at at time zone 'Europe/Berlin')                  as started_local,
    round(extract(epoch from finished_at - started_at))::int   as duration_s,
    rows_inserted,
    round(extract(epoch from now() - started_at) / 60)::int    as minutes_ago
from {{ source('ops', 'ingestion_runs') }}
where started_at > now() - interval '48 hours'

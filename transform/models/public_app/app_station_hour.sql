-- Departures per station x hour x train category, always current.
-- Older days come from the daily aggregate; the last two Berlin days are computed live from the
-- fact table, so the app never waits for the 03:20 UTC daily job.
with cutoff as (
    select (now() at time zone 'Europe/Berlin')::date - 1 as live_from
),

hist as (
    select service_date, service_hour, eva, train_category, departures, departures_not_cancelled,
           punctual_departures, cancellations, avg_dep_delay_min
    from {{ ref('agg_station_hour') }}
    where service_date < (select live_from from cutoff)
),

live as (
    select
        service_date,
        service_hour,
        eva,
        train_category,
        count(*)::int                                        as departures,
        count(*) filter (where not is_cancelled)::int        as departures_not_cancelled,
        count(*) filter (where is_punctual)::int             as punctual_departures,
        count(*) filter (where is_cancelled)::int            as cancellations,
        round(avg(dep_delay_min) filter (where not is_cancelled), 2)::numeric(8,2) as avg_dep_delay_min
    from {{ ref('fact_stop_event') }}
    where planned_dep is not null
      and planned_dep < now()
      and service_date >= (select live_from from cutoff)
    group by 1, 2, 3, 4
)

select
    u.service_date,
    u.service_hour,
    extract(isodow from u.service_date)::int as iso_weekday,
    u.eva,
    s.station_name,
    coalesce(u.train_category, 'other')      as train_category,
    u.departures,
    u.departures_not_cancelled,
    u.punctual_departures,
    u.cancellations,
    u.avg_dep_delay_min
from (select * from hist union all select * from live) u
join {{ ref('stations') }} s using (eva)

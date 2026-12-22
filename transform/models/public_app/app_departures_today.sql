-- Today's departures (Berlin date) for the station table. Times are Berlin wall-clock.
select
    f.stop_id,
    f.eva,
    s.station_name,
    f.train_category,
    f.train_number,
    f.line,
    f.planned_platform,
    (f.planned_dep at time zone 'Europe/Berlin') as planned_dep_local,
    (f.actual_dep at time zone 'Europe/Berlin')  as actual_dep_local,
    f.dep_delay_min,
    f.is_cancelled,
    f.platform_changed,
    f.has_realtime,
    f.delay_band,
    (coalesce(f.actual_dep, f.planned_dep) <= now()) as is_departed
from {{ ref('fact_stop_event') }} f
join {{ ref('stations') }} s using (eva)
where f.service_date = (now() at time zone 'Europe/Berlin')::date
  and f.planned_dep is not null

-- Station list for the app's filters and map.
select eva, station_name, lat, lon
from {{ ref('stations') }}

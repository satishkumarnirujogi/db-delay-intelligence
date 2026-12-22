import io
import zipfile
from datetime import date

from webexport.track_plan import build, day_start, running

FILES = {
    "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                    "s,1,1,1,1,1,0,0,20261201,20261231\n",
    "calendar_dates.txt": "service_id,date,exception_type\ns,20261225,2\nx,20261222,1\n",
    "routes.txt": "route_id,route_short_name\nr,ICE 18\n",
    "trips.txt": "route_id,service_id,trip_id\nr,s,ours\nr,x,elsewhere\nr,never,off\n",
    "stops.txt": "stop_id,stop_name,stop_lat,stop_lon\np1,München Hbf,48.1402,11.558\np2,München Hbf,48.1403,11.559\n"
                 "q,Ingolstadt Hbf,48.7447,11.4372\nz,Kiel Hbf,54.3147,10.1319\n",
    "stop_times.txt": "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
                      "ours,24:10:00,24:12:00,q,1\nours,23:30:00,23:30:00,p2,0\nelsewhere,10:00:00,10:00:00,z,0\noff,10:00:00,10:00:00,p1,0\n",
}


def test_only_our_trains_with_stops_in_order():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for name, text in FILES.items():
            z.writestr(name, text)
    plan = build(buf.getvalue(), date(2026, 12, 22), "v1")
    assert list(plan["trips"]) == ["ours"]
    line, *calls = plan["trips"]["ours"]
    assert line == "ICE 18"
    assert [plan["stops"][calls[i + 1]][0] for i in (0, 4)] == ["München Hbf", "Ingolstadt Hbf"]
    assert plan["stops"][calls[1]][3] == 8000261
    assert calls[4 + 2:] == [24 * 60 + 10, 24 * 60 + 12]


def test_exceptions_add_and_remove_days():
    cal = [{"service_id": "s", "friday": "1", "start_date": "20261201", "end_date": "20261231"}]
    exc = [{"service_id": "s", "date": "20261225", "exception_type": "2"}, {"service_id": "x", "date": "20261225", "exception_type": "1"}]
    assert running(cal, exc, [date(2026, 12, 25)]) == {"x"}


def test_clock_change_day_starts_an_hour_off():
    assert day_start(date(2026, 3, 29)) - day_start(date(2026, 3, 28)) == 23 * 3600

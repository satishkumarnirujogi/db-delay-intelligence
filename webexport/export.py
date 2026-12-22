"""Write the JSON files the public website (web/) reads. The site never touches the database.
    python -m webexport.export live             # every pipeline run: live.json
    python -m webexport.export daily            # once a day: stations.json, trains.json, trains/<shard>.json
    python -m webexport.export live --out DIR   # write to a folder instead of the public `site` bucket
"""
import argparse
import json
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

from ingestion import loader, storage

BERLIN = ZoneInfo("Europe/Berlin")
BUCKET = "site"
SHARDS = 64
HISTORY_DAYS = 30
LONG_DISTANCE = {"ICE", "IC", "EC", "ECE", "RJ", "RJX", "FLX", "NJ", "EN", "ES", "EST", "TGV", "THA", "WB", "D"}  # as FAST in web/js/track.js
MIN_DAYS = 3  # a train seen on fewer days has no meaningful history
ALIASES = {"München Hbf Gl.5-10": "München Hbf"}


def label(category: str | None, number: str | None, line: str | None) -> str:
    """The name on the station display: RE1, S28, FLX 20, ICE 508 - never 'RE RE1'."""
    if line:
        return line if line[0].isalpha() else f"{category or ''} {line}".strip()
    return f"{category or ''} {number or ''}".strip()


def shard(key: str) -> int:
    """Same hash as shardOf() in web/js/data.js."""
    h = 0
    for ch in key:
        h = (h * 31 + ord(ch)) % 4294967296
    return h % SHARDS


# Every tracked stop of trips that ran in the last 10 h or leave in the next few. trip = stop_id without its index.
LIVE = """
select regexp_replace(f.stop_id, '-[0-9]+$', '') as trip,
       f.eva, f.train_category, f.train_number, f.line, p.route_ppth,
       extract(epoch from f.planned_arr)::bigint as pa, extract(epoch from f.actual_arr)::bigint as aa,
       extract(epoch from f.planned_dep)::bigint as pd, extract(epoch from f.actual_dep)::bigint as ad,
       f.planned_platform, case when f.platform_changed then c.changed_platform end as new_platform,
       f.is_cancelled, f.has_realtime,
       round(m.pred_delay_min::numeric, 0)::int as pred, round(m.p_late::numeric * 100)::int as p_late
from marts.fact_stop_event f
join staging.plan_stops p using (stop_id)
left join intermediate.int_stop_latest_change c using (stop_id)
left join ml.predictions m using (stop_id)
where f.planned_event_at > now() - interval '10 hours'
order by trip, f.planned_event_at
"""

# Usual running time from one tracked station to the next ones, from the last week. Used only to place a
# train on the map when DB has not published its next tracked stop yet (plans appear about an hour ahead).
USUAL_LEGS = """
with t as (
    select regexp_replace(stop_id, '-[0-9]+$', '') as trip, train_category || '-' || train_number as key,
           eva, planned_arr, planned_dep, planned_event_at
    from marts.fact_stop_event
    where service_date >= (now() at time zone 'Europe/Berlin')::date - 8
      and train_category || '-' || train_number = any(%s)
)
select a.key, a.eva, b.eva,
       (percentile_disc(0.5) within group (order by extract(epoch from b.planned_arr - a.planned_dep)))::int as secs
from t a join t b on b.trip = a.trip and b.planned_arr > a.planned_dep
group by 1, 2, 3
"""

LAST_HOUR = """
select eva, count(*)::int, count(*) filter (where is_punctual)::int, count(*) filter (where is_cancelled)::int,
       coalesce(round(avg(dep_delay_min) filter (where not is_cancelled), 1), 0)::float
from marts.fact_stop_event
where planned_dep between now() - interval '60 minutes' and now()
group by eva
"""

FRESH = "select extract(epoch from max(finished_at))::bigint from ops.ingestion_runs where job = 'changes' and status = 'success'"


def next_leg(stop: dict, onward: list[str], names: dict[str, int], usual: dict[int, int]) -> list | None:
    """[eva, estimated arrival] of the next tracked station after the last published stop, or None."""
    if not stop["pd"]:
        return None
    for name in onward:
        eva = names.get(ALIASES.get(name, name))
        if eva and eva != stop["eva"] and eva in usual:
            return [eva, stop["ad"] + usual[eva]]
    return None


def build_live(conn, now: int) -> dict:
    names = {n: e for e, n in conn.execute("select eva, station_name from intermediate.stations")}
    cur = conn.execute(LIVE)
    cols = [d.name for d in cur.description]
    trips = defaultdict(list)
    for r in cur.fetchall():
        trips[r[0]].append(dict(zip(cols, r, strict=True)))

    keys = list({f"{s[0]['train_category']}-{s[0]['train_number']}" for s in trips.values()})
    usual = defaultdict(dict)
    for key, a, b, secs in conn.execute(USUAL_LEGS, (keys,)):
        usual[key, a][b] = secs

    out = []
    for stops in trips.values():
        first, last = stops[0], stops[-1]
        key = f"{first['train_category']}-{first['train_number']}"
        paths = [(s["route_ppth"] or "").split("|") if s["pd"] and s["route_ppth"] else [] for s in stops]
        leg = None if last["is_cancelled"] else next_leg(last, paths[-1], names, usual[key, last["eva"]])
        ends = max(last["ad"] or 0, last["aa"] or 0, leg[1] if leg else 0)
        # The live tracker follows long-distance trains beyond our last station, so keep them while they may still run.
        beyond = first["train_category"] in LONG_DISTANCE and len(paths[-1]) > 0
        if ends < now - (6 * 3600 if beyond else 20 * 60):
            continue
        route = next((p for p in paths if p), [])
        out.append({
            "k": key,
            "l": label(first["train_category"], first["train_number"], first["line"]),
            "r": route,  # stops after the first tracked one; r[-n:] is what lies ahead at a stop with n = left
            **({"x": leg} if leg else {}),
            "s": [[s["eva"], s["pa"], s["aa"], s["pd"], s["ad"], s["planned_platform"], s["new_platform"],
                   int(s["is_cancelled"]), int(s["has_realtime"]), s["pred"], s["p_late"], len(p)]
                  for s, p in zip(stops, paths, strict=True)],
        })
    return {
        "t": now,
        "loaded": conn.execute(FRESH).fetchone()[0],
        "hour": {e: [n, ok, canc, avg] for e, n, ok, canc, avg in conn.execute(LAST_HOUR)},
        "trips": out,
    }


STATION_HOURS = """
select eva, extract(isodow from service_date)::int, service_hour, count(*)::int,
       count(*) filter (where is_punctual)::int, count(*) filter (where is_cancelled)::int,
       coalesce(round(avg(dep_delay_min) filter (where not is_cancelled), 1), 0)::float
from marts.fact_stop_event
where planned_dep < now() - interval '1 hour' and service_date >= %s
group by 1, 2, 3 order by 1, 2, 3
"""

STATION_DAYS = """
select eva, service_date, count(*)::int, count(*) filter (where is_punctual)::int
from marts.fact_stop_event
where planned_dep < now() - interval '1 hour' and service_date >= %s and service_date < %s
group by 1, 2 order by 1, 2
"""

TRAIN_HISTORY = """
select train_category, train_number, line, eva, service_date,
       to_char(planned_arr at time zone 'Europe/Berlin', 'HH24:MI'),
       to_char(planned_dep at time zone 'Europe/Berlin', 'HH24:MI'),
       case when planned_arr is not null then arr_delay_min end,
       case when planned_dep is not null then dep_delay_min end, is_cancelled
from marts.fact_stop_event
where train_category is not null and train_number is not null
  and service_date >= %s and service_date < %s
order by service_date, planned_event_at
"""


# Said vs. happened, 25-65 min ahead: the honesty table on the site's "How it works" page.
CALIBRATION = """
select round(100 * avg(p_late)::numeric)::int, round(100 * avg((actual_delay_min >= 6)::int))::int, count(*)::int
from ml.feature_log
where p_late is not null and actual_delay_min is not null and not actual_cancelled
  and planned_dep > now() - interval '14 days'
group by least(floor(p_late * 5), 4) order by 1
"""


def build_daily(conn, today) -> dict[str, object]:
    start = today - timedelta(days=HISTORY_DAYS)
    day = lambda d: (d - start).days

    stations = {e: {"h": [], "d": []} for e, in conn.execute("select eva from intermediate.stations")}
    for eva, *row in conn.execute(STATION_HOURS, (start,)):
        stations[eva]["h"].append(row)
    for eva, d, n, ok in conn.execute(STATION_DAYS, (start, today)):
        stations[eva]["d"].append([day(d), n, ok])

    trains: dict[str, dict] = {}
    for cat, num, line, eva, d, arr, dep, arr_delay, dep_delay, cancelled in conn.execute(TRAIN_HISTORY, (start, today)):
        t = trains.setdefault(f"{cat}-{num}", {"l": label(cat, num, line), "s": {}, "days": set()})
        t["days"].add(d)
        st = t["s"].setdefault(eva, {"a": arr, "d": dep, "h": []})
        st["a"], st["d"] = arr, dep  # rows come oldest first, so the latest timetable wins
        st["h"].append([day(d), "x"] if cancelled else [day(d), arr_delay, dep_delay])

    shards: list[dict] = [{} for _ in range(SHARDS)]
    index = []
    for key, t in trains.items():
        if len(t["days"]) < MIN_DAYS:
            continue
        shards[shard(key)][key] = {"l": t["l"], "s": t["s"]}
        if not t["l"].startswith("S"):  # nobody looks up an S-Bahn by its run number
            index.append([key, t["l"], len(t["days"]), list(t["s"])])
    base = {"start": start.isoformat(), "end": today.isoformat()}
    files: dict[str, object] = {
        "stations.json": {**base, "st": stations, "cal": [list(r) for r in conn.execute(CALIBRATION)]},
        "trains.json": sorted(index),
    }
    files |= {f"trains/{i}.json": {**base, "tr": s} for i, s in enumerate(shards)}
    return files


def write(files: dict[str, object], out: str | None, max_age: int) -> None:
    def one(item):
        name, obj = item
        body = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
        if out:
            path = Path(out) / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        else:
            storage.upload(name, body, "application/json", BUCKET, max_age=max_age)
        return len(body)

    with ThreadPoolExecutor(8) as ex:
        sizes = list(ex.map(one, files.items()))
    print(f"wrote {len(files)} file(s), {sum(sizes) / 1024:.0f} KB, largest {max(sizes) / 1024:.0f} KB")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["live", "daily"])
    ap.add_argument("--out")
    args = ap.parse_args()
    now = datetime.now(BERLIN)
    with loader.connect() as conn:
        if args.mode == "live":
            files, max_age = {"live.json": build_live(conn, int(now.timestamp()))}, 60
        else:
            files, max_age = build_daily(conn, now.date()), 3600
    write(files, args.out, max_age)


if __name__ == "__main__":
    main()

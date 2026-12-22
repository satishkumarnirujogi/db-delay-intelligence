"""Timetable for the live tracker: every stop of the long-distance trains that call at our stations.
    python -m webexport.track_plan             # upload plan.json to the public `site` bucket, only if it changed
    python -m webexport.track_plan --out DIR   # write to a folder instead

Source: gtfs.de long-distance feed (CC BY-SA 4.0). Its trip ids match the live delays that
supabase/functions/track reads every minute, so this file must follow every new version of the feed.
"""
import argparse
import csv
import io
import json
import math
import zipfile
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

from ingestion import storage

URL = "https://download.gtfs.de/germany/fv_free/latest.zip"
BERLIN = ZoneInfo("Europe/Berlin")
BUCKET = "site"
SEEDS = Path(__file__).resolve().parent.parent / "transform/seeds/stations.csv"
NEAR_M = 500  # a stop this close to one of our stations is that station


def day_start(day: date) -> int:
    """GTFS counts from noon minus 12 h, which differs from midnight on the two clock-change days."""
    return int(datetime(day.year, day.month, day.day, 12, tzinfo=BERLIN).timestamp()) - 12 * 3600


def seconds(hms: str) -> int:
    h, m, s = hms.split(":")  # hours go past 24 for trains that run over midnight
    return int(h) * 3600 + int(m) * 60 + int(s)


def running(calendar: list[dict], exceptions: list[dict], days: list[date]) -> set[str]:
    """Services that run on at least one of the days."""
    out = set()
    for d in days:
        key, weekday = f"{d:%Y%m%d}", d.strftime("%A").lower()
        on = {c["service_id"] for c in calendar if c["start_date"] <= key <= c["end_date"] and c[weekday] == "1"}
        for e in exceptions:
            if e["date"] == key:
                (on.add if e["exception_type"] == "1" else on.discard)(e["service_id"])
        out |= on
    return out


def nearest(lat: float, lon: float, ours: list[tuple]) -> int | None:
    def metres(s):
        return math.hypot((s[2] - lon) * 111320 * math.cos(math.radians(lat)), (s[1] - lat) * 110574)
    best = min(ours, key=metres)
    return best[0] if metres(best) < NEAR_M else None


def build(content: bytes, today: date, version: str) -> dict:
    z = zipfile.ZipFile(io.BytesIO(content))

    def read(name):
        return csv.DictReader(io.TextIOWrapper(z.open(name), "utf-8-sig")) if name in z.namelist() else iter(())

    with open(SEEDS, encoding="utf-8") as f:
        ours = [(int(r["eva"]), float(r["lat"]), float(r["lon"])) for r in csv.DictReader(f)]
    days = [today + timedelta(days=i) for i in (-1, 0, 1)]
    services = running(list(read("calendar.txt")), list(read("calendar_dates.txt")), days)
    lines = {r["route_id"]: r["route_short_name"] for r in read("routes.txt")}
    trips = {r["trip_id"]: lines[r["route_id"]] for r in read("trips.txt") if r["service_id"] in services}

    stops, index, places = [], {}, {}
    for r in read("stops.txt"):  # one entry per place, not per platform
        lat, lon = float(r["stop_lat"]), float(r["stop_lon"])
        place = (r["stop_name"], round(lat, 4), round(lon, 4), nearest(lat, lon, ours))
        same = (r["stop_name"], place[3])
        if same not in places:
            places[same] = len(stops)
            stops.append(place)
        index[r["stop_id"]] = places[same]

    calls = defaultdict(list)
    for r in read("stop_times.txt"):
        if r["trip_id"] in trips:
            calls[r["trip_id"]].append((int(r["stop_sequence"]), index[r["stop_id"]],
                                        seconds(r["arrival_time"]), seconds(r["departure_time"])))
    # [line, sequence, stop, arrival, departure, sequence, ...]: flat and in minutes, to stay small
    plan = {tid: [trips[tid], *(v for q, s, a, d in sorted(c) for v in (q, s, a // 60, d // 60))]
            for tid, c in calls.items() if any(stops[s][3] for _, s, _, _ in c)}
    used = sorted({v for p in plan.values() for v in p[2::4]})
    new = {s: i for i, s in enumerate(used)}
    for p in plan.values():
        p[2::4] = [new[s] for s in p[2::4]]
    return {"v": version, "days": {f"{d:%Y%m%d}": day_start(d) for d in days},
            "stops": [stops[s] for s in used], "trips": plan}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out")
    args = ap.parse_args()
    today = datetime.now(BERLIN).date()
    head = requests.head(URL, timeout=30, allow_redirects=True)
    head.raise_for_status()
    version = f"{today:%Y%m%d} {head.headers.get('Last-Modified', '')}"
    if not args.out:
        old = storage.download("plan.json", BUCKET)
        if old and json.loads(old)["v"] == version:
            print("plan is up to date")
            return
    r = requests.get(URL, timeout=60)
    r.raise_for_status()
    plan = build(r.content, today, version)
    body = json.dumps(plan, ensure_ascii=False, separators=(",", ":")).encode()
    if args.out:
        Path(args.out, "plan.json").write_bytes(body)
    else:
        storage.upload("plan.json", body, "application/json", BUCKET, max_age=60)
    print(f"plan: {len(plan['trips'])} trips, {len(plan['stops'])} stops, {len(body) // 1024} KB")


if __name__ == "__main__":
    main()

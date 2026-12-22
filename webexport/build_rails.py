"""Builds web/rails.json: the real tracks between our stations, so the site's trains follow the line they run on.

One-off, rerun only when stations or lines change:
    python -m webexport.build_rails <folder>          # everything
    python -m webexport.build_rails <folder> --hops   # keep the lines between our stations; needs no database
The folder caches the downloads: tracks from OpenStreetMap, stop positions from Trainline (both ODbL). The stop patterns come from today's timetable in the warehouse:
an ICE that skips every stop between Köln and Frankfurt takes the high-speed line, an IC via Koblenz the Rhine.
"hops" are the tracks from one stop to the next, for the parts of a long-distance route beyond our stations.
"""
import csv
import json
import math
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from itertools import pairwise
from pathlib import Path

import numpy as np
import requests
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra

from ingestion import loader
from webexport import track_plan

ROOT = Path(__file__).resolve().parent.parent
MIRRORS = ["https://overpass.private.coffee/api/interpreter", "https://overpass-api.de/api/interpreter"]
STATIONS = "https://raw.githubusercontent.com/trainline-eu/stations/master/stations.csv"  # ODbL
LATS = [47.4, 48.6, 49.6, 50.6, 51.6, 52.6, 54.0]
BOXES = [(a, x, b, y) for a, b in pairwise(LATS) for x, y in ((6.0, 10.3), (10.3, 14.6))]
BOXES += [(54.0, x, 55.1, y) for x, y in ((6.0, 10.3), (10.3, 14.6))]  # the coast
CELL = 0.0006  # degrees: tracks closer than about 50 m become one line
REACH = 350    # metres from a station's point to the tracks that serve it


def download(folder: Path) -> None:
    jobs = {f"r{i}": 'way["railway"="rail"]["usage"~"^(main|branch)$"][!"service"]'
                     f'({",".join(map(str, b))});out body geom;' for i, b in enumerate(BOXES)}

    def one(item):
        name, query = item
        path = folder / f"{name}.json"
        for attempt in range(0 if path.exists() else 12):
            r = requests.post(MIRRORS[attempt % 2], data={"data": "[out:json][timeout:90];" + query},
                              headers={"User-Agent": "rail-map-build/1.0"}, timeout=120)
            if r.ok and "json" in r.headers.get("content-type", "") and "remark" not in r.json():
                path.write_text(json.dumps(r.json()["elements"]))
                return
            time.sleep(min(4 * 2 ** attempt, 40))
        if not path.exists():
            raise SystemExit(f"{name}: OpenStreetMap servers are busy, try again later")

    folder.mkdir(parents=True, exist_ok=True)
    if not (folder / "stations.csv").exists():
        r = requests.get(STATIONS, timeout=120)
        r.raise_for_status()
        (folder / "stations.csv").write_bytes(r.content)
    with ThreadPoolExecutor(2) as ex:
        list(ex.map(one, jobs.items()))


def metres(a, b) -> float:
    return math.hypot((a[0] - b[0]) * 111320 * math.cos(math.radians((a[1] + b[1]) / 2)), (a[1] - b[1]) * 110574)


def norm(name: str) -> str:
    s = unicodedata.normalize("NFD", name.lower().replace("ß", "ss")).encode("ascii", "ignore").decode()
    s = s.replace("hauptbahnhof", "hbf").replace("fernbahnhof", "fernbf").replace("(main)", "(m)")
    return re.sub(r"[^a-z0-9]", "", s)


def short(name: str) -> str:
    """'Hamm(Westf)Hbf' and 'Hamm (Westfalen)' are the same place."""
    return norm(re.sub(r"\(.*?\)|\bGl\..*|Hbf|Hauptbahnhof|Lutherstadt|Str(aße|\.)", " ", name))


def simplify(pts: list, tol: float) -> list:
    """Douglas-Peucker, tolerance in metres."""
    k = 111320 * math.cos(math.radians(pts[0][1]))
    xy = np.array(pts) * (k, 110574)
    keep, stack = {0, len(pts) - 1}, [(0, len(pts) - 1)]
    while stack:
        i, j = stack.pop()
        if j - i < 2:
            continue
        a, d = xy[i], xy[j] - xy[i]
        p = xy[i + 1:j] - a
        t = np.clip(p @ d / max(d @ d, 1e-9), 0, 1)
        far = np.hypot(*(p - t[:, None] * d).T)
        m = int(far.argmax())
        if far[m] > tol:
            keep.add(i + 1 + m)
            stack += [(i, i + 1 + m), (i + 1 + m, j)]
    return [pts[i] for i in sorted(keep)]


def encode(pts: list) -> list[int]:
    """Whole numbers of 1/10000 degree, each point relative to the one before."""
    q = [(round(x * 1e4), round(y * 1e4)) for x, y in pts]
    return [v for a, b in zip([(0, 0), *q], q) for v in (b[0] - a[0], b[1] - a[1])]


class Network:
    def __init__(self, folder: Path):
        self.ids, sums, edges = {}, [], {}
        self.main = []
        for i in range(len(BOXES)):
            for way in json.loads((folder / f"r{i}.json").read_text()):
                tags = way["tags"]
                num = re.match(r"\d+", tags.get("maxspeed", ""))
                speed = max(30, int(num[0]) if num else 100 if tags["usage"] == "main" else 60) / 3.6
                pts = [(p["lon"], p["lat"]) for p in way["geometry"]]
                if tags["usage"] == "main":
                    self.main.append((way["id"], pts))
                prev = None
                for p in pts:
                    key = (round(p[0] / CELL / 1.6), round(p[1] / CELL))
                    n = self.ids.setdefault(key, len(self.ids))
                    if n == len(sums):
                        sums.append([0.0, 0.0, 0])
                    s = sums[n]
                    s[0] += p[0]
                    s[1] += p[1]
                    s[2] += 1
                    if prev and prev[0] != n:
                        e = (min(prev[0], n), max(prev[0], n))
                        cost = metres(prev[1], p) / speed
                        edges[e] = min(edges.get(e, 1e9), cost)
                    prev = (n, p)
        self.xy = np.array([(a / c, b / c) for a, b, c in sums])
        self.edges = edges

    def connect(self, places: dict[str, tuple]) -> None:
        """Every place gets a way out onto nearby tracks and a separate way in, so no train can hop levels there."""
        base = len(self.xy)
        self.out = {k: base + 2 * i for i, k in enumerate(places)}
        rows = [(a, b, c) for (a, b), c in self.edges.items()] + [(b, a, c) for (a, b), c in self.edges.items()]
        for k, p in places.items():
            d = np.hypot((self.xy[:, 0] - p[0]) * 111320 * math.cos(math.radians(p[1])), (self.xy[:, 1] - p[1]) * 110574)
            for n in np.flatnonzero(d < max(REACH, d.min() + 1)):
                rows += [(self.out[k], n, d[n] / 8 + 1), (n, self.out[k] + 1, d[n] / 8 + 1)]
        i, j, c = zip(*rows)
        size = base + 2 * len(places)
        self.graph = csr_matrix((c, (i, j)), shape=(size, size))
        self.base = base
        self.trees = {}

    def hop(self, a: str, b: str) -> tuple[float, list]:
        if a not in self.trees:
            self.trees[a] = dijkstra(self.graph, indices=self.out[a], return_predecessors=True, limit=6 * 3600)
        dist, pred = self.trees[a]
        n, path = self.out[b] + 1, []
        if not np.isfinite(dist[n]):
            return math.inf, []
        while n != self.out[a]:
            if n < self.base:
                path.append(tuple(self.xy[n]))
            n = pred[n]
        return float(dist[self.out[b] + 1]), path[::-1]


def main(folder: Path) -> None:
    download(folder)
    with open(ROOT / "transform/seeds/stations.csv", encoding="utf-8") as f:
        ours = {int(r["eva"]): r for r in csv.DictReader(f)}
    by_name = {r["station_name"]: e for e, r in ours.items()} | {"München Hbf Gl.5-10": 8000261}
    patterns = defaultdict(Counter)
    with loader.connect() as conn:
        for eva, route in conn.execute("select eva, route_ppth from staging.plan_stops "
                                       "where planned_dep is not null and route_ppth is not null"):
            via = []
            for name in route.split("|"):
                other = by_name.get(name)
                if other and other != eva:
                    flip = eva > other
                    patterns[min(eva, other), max(eva, other)][tuple(via[::-1] if flip else via)] += 1
                    break
                via.append(name)

    known = defaultdict(list)
    with open(folder / "stations.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f, delimiter=";"):
            if r["country"] == "DE" and r["latitude"]:
                for key in {norm(r["name"]), short(r["name"])}:
                    known[key].append((float(r["longitude"]), float(r["latitude"])))
    places = {str(e): (float(r["lon"]), float(r["lat"])) for e, r in ours.items()}
    missing = Counter()
    for (a, b), vias in patterns.items():
        for via in vias:
            for name in via:
                found = known.get(norm(name)) or known.get(short(name))
                if not found:
                    missing[name] += 1
                elif name not in places:  # the same name can exist twice: take the one least out of the way
                    places[name] = min(found, key=lambda p: metres(p, places[str(a)]) + metres(p, places[str(b)]))
    net = Network(folder)
    net.connect(places)
    print(len(net.xy), "track points,", len(places), "places,", len(missing), "names not found:", list(missing)[:12])

    paths, index, pairs = [], {}, {}
    evas = sorted(ours)
    for a in evas:
        for b in evas:
            if a >= b:
                continue
            seen = {}
            for via, count in [((), 0), *patterns[a, b].most_common()]:
                stops = [str(a), *(v for v in via if v in places), str(b)]
                pts, secs = [places[str(a)]], 0
                for x, y in pairwise(stops):
                    t, p = net.hop(x, y)
                    secs += t
                    pts += p
                if not math.isfinite(secs):
                    print("no track:", ours[a]["station_name"], ours[b]["station_name"], via)
                    continue
                pts = simplify([*pts, places[str(b)]], 60)
                km = sum(metres(x, y) for x, y in pairwise(pts)) / 1000
                same = next((i for i, o in seen.items() if alike(paths[i], pts)), None)
                if same is None:
                    same = len(paths)
                    paths.append(pts)
                    seen[same] = []
                    index[same] = (a, b, count, round(km), round(secs / 60))
                seen[same] += [v for v in via if v not in seen[same]]
            if seen:
                pairs[f"{a}-{b}"] = [[i, *v] for i, v in seen.items()]
    for i, (a, b, count, km, mins) in index.items():
        direct = metres(places[str(a)], places[str(b)]) / 1000
        if count or km > 1.6 * direct:
            print(f"{ours[a]['station_name']} - {ours[b]['station_name']}: {km} km (straight {direct:.0f}), {mins} min, {count} trains, {len(paths[i])} points")

    finish(net, folder, [encode(p) for p in paths], pairs)


def finish(net: Network, folder: Path, paths: list, pairs: dict) -> None:
    lines, routes = backdrop(net), hops(net, folder)
    out = {"paths": paths, "pairs": pairs, "net": lines, "hops": routes}
    text = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    (ROOT / "web/rails.json").write_text(text, encoding="utf-8")
    print(len(paths), "paths,", len(lines), "backdrop lines,", len(routes), "hops,", len(text) // 1024, "KB")


def hops(net: Network, folder: Path) -> dict[str, list[int]]:
    """'A|B' -> track, for every two stops in a row in the coming weeks' timetable. Stops outside the downloaded area are left out."""
    feed = folder / "fv.zip"
    if not feed.exists():
        r = requests.get(track_plan.URL, timeout=120)
        r.raise_for_status()
        feed.write_bytes(r.content)
    content, places, wanted = feed.read_bytes(), {}, set()
    for i in range(0, 42, 3):  # each plan covers three days
        plan = track_plan.build(content, date.today() + timedelta(days=i), "")
        for trip in plan["trips"].values():
            stops = [plan["stops"][s] for s in trip[2::4]]
            for name, lat, lon, _ in stops:
                if any(a <= lat <= b and x <= lon <= y for a, x, b, y in BOXES):
                    places[name] = (lon, lat)
            wanted |= {tuple(sorted((a[0], b[0]))) for a, b in pairwise(stops) if a[0] != b[0]}
    net.connect(places)
    out = {}
    for a, b in sorted(wanted):
        if a not in places or b not in places:
            continue
        secs, pts = net.hop(a, b)
        km, direct = sum(metres(p, q) for p, q in pairwise(pts)) / 1000, metres(places[a], places[b]) / 1000
        if not math.isfinite(secs) or len(pts) < 2 or km > 1.8 * direct + 10:
            print(f"no track: {a} - {b}, {km:.0f} km for {direct:.0f}")
            continue
        out[f"{a}|{b}"] = encode(simplify([places[a], *pts, places[b]], 80))
    return out


def backdrop(net: Network) -> list:
    """The whole main-line network: tracks thinned to a 1 km grid, joined into long lines."""
    grid = defaultdict(set)
    for _, pts in net.main:
        cells = [(round(x / 0.013), round(y / 0.008)) for x, y in pts]
        for a, b in pairwise(cells):
            if a != b and max(abs(a[0] - b[0]), abs(a[1] - b[1])) == 1:
                grid[a].add(b)
                grid[b].add(a)
    spots = defaultdict(list)
    for _, pts in net.main:
        for x, y in pts:
            spots[round(x / 0.013), round(y / 0.008)].append((x, y))
    where = {c: tuple(np.mean(spots[c], axis=0)) for c in grid}
    lines = []
    for start in sorted(grid, key=lambda c: len(grid[c]) != 1):  # line ends first, then whatever is left
        while grid[start]:
            run, here = [start], start
            while grid[here]:
                old = run[-2] if len(run) > 1 else here
                step = max(grid[here], key=lambda n: (n[0] - here[0]) * (here[0] - old[0]) + (n[1] - here[1]) * (here[1] - old[1]))
                grid[here].discard(step)
                grid[step].discard(here)
                run.append(step)
                here = step
            if len(run) > 3:
                lines.append(encode(simplify([where[c] for c in run], 250)))
    return lines


def alike(p: list, q: list) -> bool:
    """Same line? Every corner of one lies within 700 m of the other."""
    def off(a, b):
        a, b = (np.array(v) * (111320 * math.cos(math.radians(p[0][1])), 110574) for v in (a, b))
        d, s = np.diff(b, axis=0), b[:-1]
        rel = a[:, None] - s
        t = np.clip((rel * d).sum(2) / np.maximum((d * d).sum(1), 1e-9), 0, 1)
        return np.hypot(*np.moveaxis(rel - t[..., None] * d, 2, 0)).min(1).max()
    return max(off(p, q), off(q, p)) < 700


if __name__ == "__main__":
    where = Path(sys.argv[1])
    if "--hops" in sys.argv:
        download(where)
        old = json.loads((ROOT / "web/rails.json").read_text(encoding="utf-8"))
        finish(Network(where), where, old["paths"], old["pairs"])
    else:
        main(where)

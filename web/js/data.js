// Everything the site knows comes from static JSON files (webexport/export.py). No database, no API key.
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const BASE = LOCAL ? "data/" : "https://cfictjtkdxezatyznkcp.supabase.co/storage/v1/object/public/site/";

export const STATIONS = [
  [8098160, "Berlin Hbf", 52.5251, 13.3694, "Berlin"], [8011113, "Berlin Südkreuz", 52.4752, 13.3655, "Berlin"],
  [8010255, "Berlin Ostbahnhof", 52.5103, 13.4348, "Berlin"], [8011102, "Berlin Gesundbrunnen", 52.5486, 13.3885, "Berlin"],
  [8010404, "Berlin-Spandau", 52.5344, 13.1975, "Berlin"], [8002549, "Hamburg Hbf", 53.553, 10.0067, "Hamburg"],
  [8000152, "Hannover Hbf", 52.3767, 9.741, "Hannover"], [8010205, "Leipzig Hbf", 51.3455, 12.3821, "Leipzig"],
  [8000105, "Frankfurt (Main) Hbf", 50.1071, 8.6638, "Frankfurt"], [8000207, "Köln Hbf", 50.943, 6.9589, "Köln"],
  [8000085, "Düsseldorf Hbf", 51.2199, 6.7942, "Düsseldorf"], [8000261, "München Hbf", 48.1402, 11.56, "München"],
  [8000284, "Nürnberg Hbf", 49.4458, 11.0823, "Nürnberg"], [8000096, "Stuttgart Hbf", 48.7843, 9.1817, "Stuttgart"],
  [8010085, "Dresden Hbf", 51.0405, 13.732, "Dresden"],
].map(([eva, name, lat, lon, city]) => ({ eva, name, lat, lon, city }));
export const byEva = new Map(STATIONS.map((s) => [s.eva, s]));

// Search ignores accents and spelling variants: "koln", "koeln" and "Köln" all match.
export const norm = (s) => s.toLowerCase().replace(/ß/g, "ss").replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u")
  .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

const S = { EVA: 0, PA: 1, AA: 2, PD: 3, AD: 4, PLAT: 5, NEWPLAT: 6, CANC: 7, RT: 8, PRED: 9, RISK: 10, LEFT: 11 };
export let live = null;

async function getJSON(path, bust = "") {
  const r = await fetch(BASE + path + bust);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

export async function loadLive() {
  const d = await getJSON("live.json", `?m=${Math.floor(Date.now() / 60000)}`);
  if (live && d.t === live.t) return false;
  const trips = d.trips.map((raw, i) => {
    const stops = raw.s.map((a) => ({
      eva: a[S.EVA], pa: a[S.PA], aa: a[S.AA], pd: a[S.PD], ad: a[S.AD], plat: a[S.PLAT], newPlat: a[S.NEWPLAT],
      canc: !!a[S.CANC], rt: !!a[S.RT], risk: a[S.RISK], onward: a[S.LEFT] ? raw.r.slice(-a[S.LEFT]) : [],
    }));
    return { id: i, key: raw.k, label: raw.l, stops, next: raw.x || null };
  });
  const deps = [];
  for (const trip of trips) for (const st of trip.stops) if (st.pd) deps.push({ trip, st, dest: st.onward.at(-1) || "", late: Math.round((st.ad - st.pd) / 60) });
  deps.sort((a, b) => a.st.ad - b.st.ad);
  live = { t: d.t, loaded: d.loaded, hour: d.hour, trips, deps };
  return true;
}

const cache = {};
const once = (key, load) => (cache[key] ??= load().catch((e) => { delete cache[key]; throw e; }));
export const loadStations = () => once("stations", () => getJSON("stations.json"));
export const loadTrainIndex = () => once("trains", () => getJSON("trains.json"));

export function shardOf(key) { // same hash as shard() in webexport/export.py
  let h = 0;
  for (const ch of key) h = (Math.imul(h, 31) + ch.codePointAt(0)) >>> 0;
  return h % 64;
}
export async function loadTrain(key) {
  const n = shardOf(key);
  const f = await once(`shard${n}`, () => getJSON(`trains/${n}.json`));
  return f.tr[key] ? { ...f.tr[key], start: f.start } : null;
}

// ---- small helpers over the live data ----
export const now = () => Date.now() / 1000;
export const upcoming = () => live.deps.filter((d) => d.st.ad > now() - 60 && d.st.pd < now() + 7800);
export const grade = (min) => (min < 6 ? "ok" : min <= 15 ? "late" : "bad");
export const rateGrade = (p) => (p === null ? "none" : p >= 80 ? "ok" : p >= 60 ? "late" : "bad");
export function hourRate(evas) { // on-time share of trains that ran, last 60 min
  let n = 0, ok = 0, delay = 0;
  for (const e of evas) { const h = live?.hour[e]; if (h) { n += h[0] - h[2]; ok += h[1]; delay += h[3] * (h[0] - h[2]); } }
  return { n, p: n ? Math.round((100 * ok) / n) : null, avg: n ? delay / n : 0 };
}

const berlin = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
export const hhmm = (s) => berlin.format(new Date(s * 1000));
export function berlinNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "short", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { wd: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday) + 1, h: +p.hour };
}

// The legs a train travels between tracked stations: [from, to, leaves, arrives, minutes late, stops in between]
export function legs(trip) {
  const run = trip.stops.filter((s) => !s.canc), out = [];
  for (let i = 0; i < run.length - 1; i++) {
    const a = run[i], b = run[i + 1], arr = b.aa || b.ad;
    if (a.ad && arr > a.ad) out.push([a.eva, b.eva, a.ad, arr, a.rt ? Math.round((a.ad - a.pd) / 60) : null, between(a, b.eva)]);
  }
  const last = run.at(-1);
  if (trip.next && last === trip.stops.at(-1) && last?.ad) out.push([last.eva, trip.next[0], last.ad, trip.next[1], last.rt ? Math.round((last.ad - last.pd) / 60) : null, between(last, trip.next[0])]);
  return out;
}

function between(stop, eva) {
  const name = norm(byEva.get(eva).name), i = stop.onward.findIndex((x) => norm(x).startsWith(name));
  return i < 0 ? [] : stop.onward.slice(0, i);
}

// ---- real tracks (webexport/build_rails.py) ----
let rails = null;
export async function loadRails() {
  const r = await fetch("rails.json");
  if (!r.ok) throw new Error(`rails.json: ${r.status}`);
  const d = await r.json();
  const decode = (v) => { const pts = []; let x = 0, y = 0; for (let i = 0; i < v.length; i += 2) pts.push([(x += v[i]) / 1e4, (y += v[i + 1]) / 1e4]); return pts; };
  rails = { pairs: d.pairs, paths: d.paths.map((v) => measured(decode(v))), net: d.net.map(decode) };
  return rails;
}
function measured(pts) { // distance from the start at every point, so a train can be placed along the line
  const at = [0];
  for (let i = 1; i < pts.length; i++) {
    const [x, y] = pts[i], [u, v] = pts[i - 1];
    at.push(at[i - 1] + Math.hypot((x - u) * Math.cos((y * Math.PI) / 180), y - v));
  }
  return { pts, at };
}
// A pair of cities can have several lines: take the one that shares the most stops with this train.
export function trackFor(a, b, stops) {
  const flip = a > b, options = rails?.pairs[flip ? `${b}-${a}` : `${a}-${b}`];
  const A = byEva.get(a), B = byEva.get(b);
  if (!options) return { ...measured([[A.lon, A.lat], [B.lon, B.lat]]), flip: false };
  const score = ([, ...names]) => stops.filter((s) => names.includes(s)).length;
  const best = options.reduce((x, y) => (score(y) > score(x) ? y : x));
  return { ...rails.paths[best[0]], flip };
}
export function pointAt({ pts, at, flip }, share) {
  const d = (flip ? 1 - share : share) * at.at(-1);
  let lo = 0, hi = at.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at[m] <= d) lo = m; else hi = m; }
  const f = at[hi] > at[lo] ? (d - at[lo]) / (at[hi] - at[lo]) : 0;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
}

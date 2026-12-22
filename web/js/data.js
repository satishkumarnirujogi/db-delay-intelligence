// Everything the site knows comes from static JSON files (webexport/export.py). No database, no API key.
import { MAX_AGE, attach, buildRuns } from "./track.js";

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
let raw = null, plan = null, track = null;

async function getJSON(path, bust = "") {
  const r = await fetch(BASE + path + bust);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}

export async function loadLive() {
  const [d, moved] = await Promise.all([getJSON("live.json", `?m=${Math.floor(Date.now() / 60000)}`), loadTrack()]);
  if (raw && d.t === raw.t && !moved) return false;
  raw = d;
  assemble(d);
  return true;
}
// An extra: without it the site still works, trains are then placed between our stations only.
async function loadTrack() {
  const before = track;
  try {
    const next = await getJSON("track.json", `?m=${Math.floor(Date.now() / 30000)}`);
    if (plan?.v !== next.v) plan = await getJSON("plan.json", `?v=${encodeURIComponent(next.v)}`);
    track = plan.v === next.v ? next : null;
  } catch { /* keep the last one until it is too old */ }
  if (track && now() - track.t > MAX_AGE) track = null;
  return track?.t !== before?.t;
}
function assemble(d) {
  const trips = d.trips.map((raw, i) => {
    const stops = raw.s.map((a) => ({
      eva: a[S.EVA], pa: a[S.PA], aa: a[S.AA], pd: a[S.PD], ad: a[S.AD], plat: a[S.PLAT], newPlat: a[S.NEWPLAT],
      canc: !!a[S.CANC], rt: !!a[S.RT], risk: a[S.RISK], onward: a[S.LEFT] ? raw.r.slice(-a[S.LEFT]) : [],
    }));
    return { id: i, key: raw.k, label: raw.l, stops, next: raw.x || null };
  });
  if (track && track.t > d.loaded) attach(trips, buildRuns(plan, track), norm);
  const deps = [];
  for (const trip of trips) for (const st of trip.stops) {
    if (!st.pd) continue;
    const ends = trip.cut && trip.cut.eva === st.eva; // it arrives here but goes no further
    deps.push({ trip, st: ends ? { ...st, canc: true } : st, dest: ends ? trip.cut.planned : st.canc ? st.onward.at(-1) || "" : destOf(trip, st), late: Math.round((st.ad - st.pd) / 60) });
  }
  deps.sort((a, b) => a.st.ad - b.st.ad);
  live = { t: d.t, loaded: d.loaded, hour: d.hour, trips, deps, tracked: track?.t ?? null };
}

/** Where the train is going today, which can be short of its planned destination. */
export const destOf = (trip, st = trip.stops.findLast((s) => s.onward.length)) => trip.cut?.to || st?.onward.at(-1) || "";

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
// Beyond our stations, tracked trains go stop by stop; those legs carry the planned stops they pass as an 8th item.
export function legs(trip) {
  if (trip.run) {
    const plan = trip.run.calls, calls = plan.filter((c) => !c.canc), ours = calls.filter((c) => c.eva), late = (c) => (c.rt ? Math.round((c.ad - c.pd) / 60) : null);
    const first = ours.length ? calls.indexOf(ours[0]) : calls.length, last = ours.length ? calls.indexOf(ours.at(-1)) : 0;
    const main = ours.slice(1).map((b, i) => { const a = ours[i], mid = calls.slice(calls.indexOf(a) + 1, calls.indexOf(b)); return [a.eva, b.eva, a.ad, b.aa, late(a), mid.map((c) => c.name), mid]; });
    const rest = calls.slice(1).flatMap((b, i) => { const a = calls[i]; return i < first || i >= last ? [[a.eva, b.eva, a.ad, b.aa, late(a), [], [], plan.slice(plan.indexOf(a), plan.indexOf(b) + 1)]] : []; });
    return [...main, ...rest].filter((l) => l[3] > l[2]);
  }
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
  rails = { pairs: d.pairs, paths: d.paths.map((v) => measured(decode(v))), net: d.net.map(decode), hops: new Map(Object.entries(d.hops || {}).map(([k, v]) => [k, decode(v)])) };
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
  const mine = stops.map(norm), score = ([, ...names]) => names.filter((s) => mine.includes(norm(s))).length;
  const best = options.reduce((x, y) => (score(y) > score(x) ? y : x));
  return { ...rails.paths[best[0]], flip };
}
/** The track of a leg, or null where we have none (abroad, or a new line): better no dot than one off the rails. */
export function trackOf(leg) {
  const stops = leg[7];
  if (!stops) return trackFor(leg[0], leg[1], leg[5]);
  const pts = [];
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1].name, b = stops[i].name, there = rails?.hops.get(`${a}|${b}`), back = there ? null : rails?.hops.get(`${b}|${a}`);
    if (!there && !back) return null;
    pts.push(...(there || back.toReversed()));
  }
  return { ...measured(pts), flip: false };
}
// Where a stop lies along the track, as a share of its length. Null if the track doesn't pass it.
function shareOf({ pts, at, flip }, { lon, lat }) {
  const k = Math.cos((lat * Math.PI) / 180);
  let best = 0.03, where = null; // degrees, about 3 km
  for (let i = 1; i < pts.length; i++) {
    const ax = (pts[i - 1][0] - lon) * k, ay = pts[i - 1][1] - lat, dx = (pts[i][0] - pts[i - 1][0]) * k, dy = pts[i][1] - pts[i - 1][1];
    const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1))), off = Math.hypot(ax + f * dx, ay + f * dy);
    if (off < best) { best = off; where = (at[i - 1] + f * (at[i] - at[i - 1])) / at.at(-1); }
  }
  return where === null ? null : flip ? 1 - where : where;
}
// [time, share of the way, minutes late] for every moment we know where the train is on this leg.
export function marks([, , dep, arr, late, , calls = []], track) {
  const out = [[dep, 0, late]];
  for (const c of calls) {
    const share = shareOf(track, c);
    if (share === null || share <= out.at(-1)[1] || share >= 1) continue;
    out.push([c.aa, share, c.rt ? Math.round((c.aa - c.pa) / 60) : null], [c.ad, share, c.rt ? Math.round((c.ad - c.pd) / 60) : null]);
  }
  out.push([arr, 1, late]);
  return out;
}
export function progress(ms, time) {
  let i = 0;
  while (i < ms.length - 2 && ms[i + 1][0] <= time) i++;
  const [t0, s0, late] = ms[i], [t1, s1] = ms[i + 1];
  return { share: t1 > t0 ? s0 + (s1 - s0) * Math.max(0, Math.min(1, (time - t0) / (t1 - t0))) : s1, late };
}
export function pointAt({ pts, at, flip }, share) {
  const d = (flip ? 1 - share : share) * at.at(-1);
  let lo = 0, hi = at.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (at[m] <= d) lo = m; else hi = m; }
  const f = at[hi] > at[lo] ? (d - at[lo]) / (at[hi] - at[lo]) : 0;
  return [pts[lo][0] + (pts[hi][0] - pts[lo][0]) * f, pts[lo][1] + (pts[hi][1] - pts[lo][1]) * f];
}

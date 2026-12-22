// Reads live.json (plus live tracking) into trips. Used by the site and by the alert job (supabase/functions/alerts).
import { attach, buildRuns } from "./track.js";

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
/** plan and track are optional: without them trips keep the 10-minute delays. */
export function readTrips(d, plan, track) {
  const trips = d.trips.map((raw, i) => {
    const stops = raw.s.map((a) => ({
      eva: a[S.EVA], pa: a[S.PA], aa: a[S.AA], pd: a[S.PD], ad: a[S.AD], plat: a[S.PLAT], newPlat: a[S.NEWPLAT],
      canc: !!a[S.CANC], rt: !!a[S.RT], risk: a[S.RISK], onward: a[S.LEFT] ? raw.r.slice(-a[S.LEFT]) : [],
    }));
    return { id: i, key: raw.k, label: raw.l, stops, next: raw.x || null };
  });
  if (track && track.t > d.loaded) attach(trips, buildRuns(plan, track), norm);
  return trips;
}

/** Where the train is going today, which can be short of its planned destination. */
export const destOf = (trip, st = trip.stops.findLast((s) => s.onward.length)) => trip.cut?.to || st?.onward.at(-1) || "";

const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" });
/** The German calendar day of a moment: { date: "2026-12-22", wd: 1 (Monday) to 7 }. */
export function berlinDay(seconds) {
  const p = Object.fromEntries(parts.formatToParts(new Date(seconds * 1000)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, wd: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday.slice(0, 3)) + 1 };
}
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" });
export const hhmm = (s) => clock.format(new Date(s * 1000));

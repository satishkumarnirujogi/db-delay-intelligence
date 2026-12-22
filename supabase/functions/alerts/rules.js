// When does an alert speak, and what does it say? Pure functions, so every case can be tested.
import { berlinDay, byEva, destOf, hhmm, norm } from "../../../web/js/trips.js";

export const WALK = 5; // minutes to change platforms, as in the site's connection check
export const LATE = 10; // a train alert speaks from this delay on
const HOUR = 3600;

const EN = {
  late: ["{t} is {m} min late", "Leaves {s} at {h} instead of {p}."],
  now: ["{t}: delay is now {m} min", "Leaves {s} at {h} instead of {p}."],
  back: ["{t} is back on time", "Leaves {s} at {h}, so don't wait."],
  runs: ["{t} is running after all", "Leaves {s} at {h}."],
  gone: ["{t} is cancelled today", "It won't leave {s} at {p}."],
  risk: ["Tight change in {s}: {m} min", "{t} arrives at {h}, {n} leaves at {p}. {b}"],
  miss: ["You'll probably miss {n}", "{t} reaches {s} at {h}, {n} leaves at {p}. {b}"],
  fine: ["Your change in {s} looks fine again", "{m} min between {t} and {n}."],
  nextGone: ["{n} is cancelled", "Your next train from {s} isn't running. {b}"],
  firstGone: ["{t} is cancelled", "It won't reach {s}, so you can't catch {n} there."],
  backup: "Next train to {d}: {n} at {h}.",
  soon: ["{t} arrives in {m} min", "{s} at {h}{l}.{g}"], moved: ["{t} arrives later: {h}", "{s}{l}.{g}"],
  noArrival: ["{t} is cancelled", "It won't arrive in {s} at {p}."],
  late2: ", {m} min late", platform: " Platform {g}.",
  on: ["Alert is on: {t}", "This is how your alerts will look."],
};
const DE = {
  late: ["{t} hat {m} Min. Verspätung", "Abfahrt in {s} um {h} statt {p} Uhr."],
  now: ["{t}: jetzt {m} Min. Verspätung", "Abfahrt in {s} um {h} statt {p} Uhr."],
  back: ["{t} ist wieder pünktlich", "Abfahrt in {s} um {h} Uhr, also nicht warten."],
  runs: ["{t} fährt doch", "Abfahrt in {s} um {h} Uhr."],
  gone: ["{t} fällt heute aus", "Keine Abfahrt in {s} um {p} Uhr."],
  risk: ["Knapper Umstieg in {s}: {m} Min.", "{t} kommt um {h} an, {n} fährt um {p}. {b}"],
  miss: ["{n} verpasst du wahrscheinlich", "{t} ist um {h} in {s}, {n} fährt um {p}. {b}"],
  fine: ["Dein Umstieg in {s} sieht wieder gut aus", "{m} Min. zwischen {t} und {n}."],
  nextGone: ["{n} fällt aus", "Dein Anschluss in {s} fährt nicht. {b}"],
  firstGone: ["{t} fällt aus", "Er erreicht {s} nicht, {n} bekommst du dort also nicht."],
  backup: "Nächster Zug nach {d}: {n} um {h}.",
  soon: ["{t} kommt in {m} Min. an", "{s} um {h}{l}.{g}"], moved: ["{t} kommt später an: {h}", "{s}{l}.{g}"],
  noArrival: ["{t} fällt aus", "Keine Ankunft in {s} um {p} Uhr."],
  late2: ", {m} Min. zu spät", platform: " Gleis {g}.",
  on: ["Alarm ist an: {t}", "So sehen deine Alarme aus."],
};
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? "").trim();
export function message(alert, key, v) {
  const [title, body] = (alert.lang === "de" ? DE : EN)[key];
  return { title: fill(title, v), body: fill(body, v), tag: alert.id, lang: alert.lang, url: `#/train/${encodeURIComponent(alert.key)}` };
}
const line = (alert, key, v) => fill((alert.lang === "de" ? DE : EN)[key], v);

/** Is this the alert's day? Once: that date. Otherwise the weekdays in `days`, such as [1, 2, 3, 4, 5]. */
const itsDay = (alert, day) => (alert.date ? alert.date === day.date : alert.days.includes(day.wd));
const min = (seconds) => Math.round(seconds / 60);
const find = (trips, key, eva, side) => {
  for (const trip of trips) if (trip.key === key) { const stop = trip.stops.find((s) => s.eva === eva && s[side]); if (stop) return { trip, stop }; }
  return null;
};

/** Returns null (nothing to say) or { message, state }. state goes back into the alert once it was delivered. */
export function check(alert, trips, now) {
  const side = alert.kind === "train" ? "pd" : "pa", hit = find(trips, alert.key, alert.eva, side);
  if (!hit) return null;
  const day = berlinDay(hit.stop[side]);
  if (!itsDay(alert, day)) return null;
  const before = alert.state?.date === day.date ? alert.state : { date: day.date };
  const say = (key, vars, state) => ({ message: message(alert, key, { t: hit.trip.label, s: byEva.get(alert.eva).name, ...vars }), state: { ...before, ...state } });
  return { train, change, arrive }[alert.kind](alert, trips, now, hit, before, say);
}

function train(alert, trips, now, { trip, stop: s }, before, say) {
  const v = { h: hhmm(s.ad), p: hhmm(s.pd) };
  if (s.canc || trip.cut?.eva === s.eva) return before.what === "gone" || s.pd < now || s.pd > now + 3 * HOUR ? null : say("gone", v, { what: "gone" });
  if (!s.rt || s.ad < now || s.pd > now + HOUR) return null;
  const m = min(s.ad - s.pd);
  v.m = m;
  if (before.what === "gone") return say("runs", v, { what: "late", late: m });
  if (before.what !== "late") return m >= LATE ? say("late", v, { what: "late", late: m }) : null;
  // Someone who was told "20 min late" waits at home: they must hear it when the train catches up.
  if (m - before.late < 10 && before.late - m < 5) return null;
  return say(m < 1 ? "back" : "now", v, { late: m });
}

function change(alert, trips, now, { stop: a }, before, say) {
  const other = find(trips, alert.next, alert.eva, "pd"), b = other?.stop;
  if (!b || b.pd < a.pa || b.pd > a.pa + 5 * HOUR) return null;
  const n = other.trip.label;
  if (a.canc) return before.what === "firstGone" || a.pa < now || a.pa > now + 3 * HOUR ? null : say("firstGone", { n }, { what: "firstGone" });
  if (a.aa < now || a.pa > now + 1.5 * HOUR) return null;
  const nextGone = b.canc || other.trip.cut?.eva === b.eva;
  if (!nextGone && !a.rt) return null;
  const gap = Math.floor((b.ad - a.aa) / 60), what = nextGone ? "nextGone" : gap < 0 ? "miss" : gap < WALK ? "risk" : "fine";
  if (what === (before.what ?? "fine")) return null;
  if (what === "fine" && gap < WALK + 2) return null; // no flip-flop around the limit
  return say(what, { n, m: gap, h: hhmm(a.aa), p: hhmm(b.ad), b: what === "fine" ? "" : backup(alert, trips, a, other) }, { what });
}
/** The first other train that still goes where you're going. */
function backup(alert, trips, a, other) {
  const to = alert.to || destOf(other.trip, other.stop), goal = norm(to);
  let best = null;
  for (const trip of trips) {
    if (trip === other.trip) continue;
    const s = trip.stops.find((x) => x.eva === alert.eva && x.pd && !x.canc && x.ad >= a.aa + WALK * 60 && x.onward.some((y) => norm(y) === goal));
    if (s && trip.cut?.eva !== s.eva && (!best || s.ad < best.ad)) best = { ad: s.ad, label: trip.label };
  }
  return best ? line(alert, "backup", { d: to, n: best.label, h: hhmm(best.ad) }) : "";
}

function arrive(alert, trips, now, { stop: s }, before, say) {
  const late = s.rt ? min(s.aa - s.pa) : 0, g = s.newPlat || s.plat;
  const v = { h: hhmm(s.aa), p: hhmm(s.pa), m: Math.max(1, min(s.aa - now)), l: late >= 1 ? line(alert, "late2", { m: late }) : "", g: g ? ` ${line(alert, "platform", { g })}` : "" };
  if (s.canc) return before.what === "gone" || s.pa < now || s.pa > now + 3 * HOUR ? null : say("noArrival", v, { what: "gone" });
  if (s.aa < now) return null;
  if (before.aa === undefined) return s.aa - now <= alert.lead * 60 + 30 ? say("soon", v, { what: "soon", aa: s.aa }) : null;
  return s.aa - before.aa >= 300 ? say("moved", v, { aa: s.aa }) : null;
}

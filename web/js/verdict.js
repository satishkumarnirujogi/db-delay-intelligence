// One plain sentence above the numbers: the site's answer, picked by fixed rules from real data.
// Several wordings per situation; a train or station always keeps the same one, so nothing changes while you read.
import { lang } from "./i18n.js";

const EN = {
  // connection check
  sure: ["You'd very likely make it", "This change is a safe bet"],
  likely: ["You'd probably make it", "This change usually works"],
  risky: ["Risky: it could go either way", "Tight: have a plan B"],
  unlikely: ["You'd more likely miss it", "Better plan for the next train"],
  no: ["Don't count on this change", "You'd almost certainly miss it"],
  safeAt: "Allow {m} minutes to be safe: that worked on at least 9 in 10 days.", safeNever: "No gap up to 60 minutes worked on 9 in 10 days.",
  // a train's record
  few: ["Too early to tell: only {n} days of data"],
  good: ["{t} is usually on time at {s}", "You can rely on {t} at {s}"],
  okay: ["{t} is mostly on time at {s}, with some bad days", "{t} usually does fine at {s}, but not always"],
  mixed: ["{t} is hit and miss at {s}", "With {t}, on time at {s} is about a coin toss"],
  poor: ["{t} is often late at {s}", "Expect {t} to be late at {s}"],
  typical: "When it's late, it's typically by {m} minutes.", thin: "Based on only {n} days.",
  // the last days against the days before
  up: ["Getting worse: typically {a} min late on its last {n} runs, {b} min before that"],
  down: ["Getting better: typically {a} min late on its last {n} runs, {b} min before that"],
  flat: ["No clear change: its last {n} runs were about as punctual as before"],
  // live
  runOk: ["{t} is on time so far", "So far, so good: {t} is on time"], runLate: ["{t} is running a little late", "{t} is slightly behind"], runBad: ["{t} is running very late", "{t} is far behind schedule"],
  goOk: ["{t} should leave on time"], goLate: ["{t} will leave a little late"], goBad: ["{t} will leave very late"],
  endOk: ["{t} arrived on time"], endLate: ["{t} arrived a little late"], endBad: ["{t} arrived very late"],
  off: ["{t} is cancelled at {s}"], offAll: ["{t} is cancelled today"], blind: ["No live data for {t} yet"], due: "{s} at {h} instead of {p}.", dueOk: "{s} at {h}, as planned.",
  better: "Better than usual: at {s} it's typically {m} min late.", worse: "Worse than usual: at {s} it's typically {m} min late.", normal: "That's normal for this train: at {s} it's typically {m} min late.",
  // a station right now, and the whole network
  calm: ["Trains are leaving {s} smoothly", "A good hour at {s}"], some: ["Some delays at {s}", "Mixed picture at {s}"], rough: ["A rough hour at {s}: allow extra time", "Many trains are leaving {s} late"],
  netBetter: ["A better {day} than usual"], netWorse: ["A rough {day}: expect more delays than usual"], netSame: ["An ordinary {day} for train delays"],
  netOk: ["Most trains are on time right now"], netLate: ["Quite a few trains are late right now"], netBad: ["Many trains are late right now"],
  // weekdays and hours
  dayGood: ["{day} is one of the better days from {s}", "Good choice: {day}s run better than average from {s}"], dayBad: ["{day} is one of the harder days from {s}", "{day}s run worse than average from {s}"], daySame: ["{day} is an average day from {s}"],
  hourOk: ["Good time to leave"], hourLate: ["Fair, but expect some delays"], hourBad: ["Not a good time: many trains leave late"],
};
const DE = {
  sure: ["Das klappt sehr wahrscheinlich", "Dieser Umstieg ist ziemlich sicher"],
  likely: ["Das klappt wahrscheinlich", "Dieser Umstieg klappt meistens"],
  risky: ["Riskant: Es kann so oder so ausgehen", "Knapp: besser einen Plan B haben"],
  unlikely: ["Eher verpasst du den Anschluss", "Plane besser mit dem nächsten Zug"],
  no: ["Verlass dich nicht auf diesen Umstieg", "Den Anschluss verpasst du fast sicher"],
  safeAt: "Mit {m} Minuten bist du auf der sicheren Seite: Das hat an mindestens 9 von 10 Tagen gereicht.", safeNever: "Auch 60 Minuten hätten nicht an 9 von 10 Tagen gereicht.",
  few: ["Noch zu früh für ein Urteil: nur {n} Tage mit Daten"],
  good: ["{t} ist in {s} meist pünktlich", "Auf {t} ist in {s} Verlass"],
  okay: ["{t} ist in {s} oft pünktlich, hat aber schlechte Tage", "{t} klappt in {s} meistens, aber nicht immer"],
  mixed: ["{t} ist in {s} mal pünktlich, mal nicht", "Ob {t} in {s} pünktlich ist, ist fast Glückssache"],
  poor: ["{t} ist in {s} oft verspätet", "Rechne bei {t} in {s} mit Verspätung"],
  typical: "Wenn er zu spät ist, dann typischerweise {m} Minuten.", thin: "Grundlage sind nur {n} Tage.",
  up: ["Es wird schlechter: zuletzt typisch {a} Min. zu spät ({n} Fahrten), davor {b} Min."],
  down: ["Es wird besser: zuletzt typisch {a} Min. zu spät ({n} Fahrten), davor {b} Min."],
  flat: ["Kein klarer Trend: Die letzten {n} Fahrten waren etwa so pünktlich wie davor"],
  runOk: ["{t} ist bisher pünktlich", "Sieht gut aus: {t} ist pünktlich"], runLate: ["{t} ist etwas verspätet", "{t} liegt leicht hinter dem Plan"], runBad: ["{t} ist stark verspätet", "{t} liegt weit hinter dem Plan"],
  goOk: ["{t} fährt voraussichtlich pünktlich ab"], goLate: ["{t} fährt etwas später ab"], goBad: ["{t} fährt viel später ab"],
  endOk: ["{t} ist pünktlich angekommen"], endLate: ["{t} ist etwas verspätet angekommen"], endBad: ["{t} ist stark verspätet angekommen"],
  off: ["{t} fällt in {s} aus"], offAll: ["{t} fällt heute aus"], blind: ["Für {t} gibt es noch keine Live-Daten"], due: "{s} um {h} statt {p} Uhr.", dueOk: "{s} um {h} Uhr, wie geplant.",
  better: "Besser als sonst: In {s} ist er typischerweise {m} Min. zu spät.", worse: "Schlechter als sonst: In {s} ist er typischerweise {m} Min. zu spät.", normal: "Das ist normal für diesen Zug: In {s} ist er typischerweise {m} Min. zu spät.",
  calm: ["In {s} läuft es gerade rund", "Eine gute Stunde in {s}"], some: ["Einige Verspätungen in {s}", "Gemischtes Bild in {s}"], rough: ["Schwierige Stunde in {s}: mehr Zeit einplanen", "In {s} fahren viele Züge verspätet ab"],
  netBetter: ["Ein besserer {day} als sonst"], netWorse: ["Ein schwieriger {day}: mehr Verspätungen als sonst"], netSame: ["Ein ganz normaler {day} bei den Verspätungen"],
  netOk: ["Die meisten Züge sind gerade pünktlich"], netLate: ["Einige Züge sind gerade verspätet"], netBad: ["Viele Züge sind gerade verspätet"],
  dayGood: ["Der {day} gehört ab {s} zu den besseren Tagen", "Gute Wahl: Am {day} läuft es ab {s} besser als im Schnitt"], dayBad: ["Der {day} gehört ab {s} zu den schwierigeren Tagen", "Am {day} läuft es ab {s} schlechter als im Schnitt"], daySame: ["Der {day} ist ab {s} ein durchschnittlicher Tag"],
  hourOk: ["Gute Zeit für die Abfahrt"], hourLate: ["Geht, aber mit einigen Verspätungen"], hourBad: ["Keine gute Zeit: Viele Züge fahren verspätet ab"],
};

export function say(key, vars = {}, seed = "") {
  const all = [(lang === "de" ? DE : EN)[key]].flat();
  let h = 0;
  for (const c of seed) h = (Math.imul(h, 31) + c.codePointAt(0)) >>> 0;
  return all[h % all.length].replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
}

export const FEW = 10; // below this many days, a verdict says how little it rests on
const middle = (list) => { const s = [...list].sort((a, b) => a - b); return Math.max(0, s[Math.floor(s.length / 2)]); };

/** late: minutes on days it ran, total: all days including cancelled ones. */
export function connection(late, total, minutes, walk) {
  const share = (m) => late.filter((x) => x <= m - walk).length / total, p = share(minutes);
  const key = p >= 0.9 && total >= FEW ? "sure" : p >= 0.75 ? "likely" : p >= 0.4 ? "risky" : p >= 0.2 ? "unlikely" : "no";
  let safe = null;
  for (let m = 5; m <= 60 && safe === null; m++) if (share(m) >= 0.9) safe = m;
  return { key, tone: p >= 0.75 ? "ok" : p >= 0.4 ? "late" : "bad", made: late.filter((x) => x <= minutes - walk).length, safe };
}

export function record(late, total) {
  if (total < 5) return { key: "few", tone: "none", typical: null };
  const p = late.filter((m) => m < 6).length / total, bad = late.filter((m) => m >= 6);
  const [key, tone] = p >= 0.8 ? ["good", "ok"] : p >= 0.6 ? ["okay", "ok"] : p >= 0.4 ? ["mixed", "late"] : ["poor", "bad"];
  return { key, tone, typical: bad.length ? middle(bad) : null };
}

/** The last 7 runs against those before. Only a shift of 5 minutes or more counts as a change. */
export function trend(late) {
  if (late.length < 14) return null;
  const n = 7, a = middle(late.slice(-n)), b = middle(late.slice(0, -n));
  return { key: a - b >= 5 ? "up" : b - a >= 5 ? "down" : "flat", tone: a - b >= 5 ? "bad" : b - a >= 5 ? "ok" : "none", a, b, n };
}
export const median = middle;

// Live stop-by-stop tracking of long-distance trains, from the gtfs.de realtime feed.
// plan.json (webexport/track_plan.py) holds the timetable, track.json (supabase/functions/track) the current delays.
// The feed knows no train numbers, so a train is recognised by where and when it is due at our stations.
const FAST = /^(ICE|IC|EC|ECE|RJ|RJX|FLX|NJ|EN|ES|EST|TGV|THA|WB|D)-/;
export const tidy = (name) => name.replace(/\(S\)| Gl\. ?[\d-]+$/g, "");
export const MAX_AGE = 600; // seconds: older delays than this are not "live"

/** Every planned run with its current delay at each stop. Runs without live data are left out. */
export function buildRuns(plan, track) {
  const runs = [];
  for (const [id, [day, cancelled, ...info]] of Object.entries(track.d)) {
    const p = plan.trips[id], base = plan.days[day];
    if (!p || base === undefined) continue;
    const said = new Map();
    for (let i = 0; i < info.length; i += 3) said.set(info[i], [info[i + 1], info[i + 2]]);
    const calls = [];
    let late = null, clock = 0;
    for (let i = 1; i < p.length; i += 4) {
      const [name, lat, lon, eva] = plan.stops[p[i + 1]], s = said.get(p[i]), skipped = !!cancelled || s?.[0] === "x";
      const pa = base + p[i + 2] * 60, pd = base + p[i + 3] * 60;
      let a = late, d = late;
      if (s && !skipped) { a = s[0] ?? s[1]; d = s[1] ?? s[0]; late = d; }
      const aa = skipped ? pa : Math.max(pa + (a ?? 0) * 60, clock), ad = skipped ? pd : Math.max(pd + (d ?? 0) * 60, aa);
      if (!skipped) clock = ad;
      calls.push({ name, lat, lon, eva, pa, aa, pd, ad, canc: skipped, rt: a !== null, first: i === 1, last: i + 4 >= p.length });
    }
    runs.push({ id, calls });
  }
  return runs;
}

/** Attaches the matching run to each trip, as trip.run, and moves its own stops to the newer times. */
export function attach(trips, runs, norm) {
  const due = new Map();
  const put = (key, run) => { if (!due.has(key)) due.set(key, new Set()); due.get(key).add(run); };
  for (const run of runs) for (const c of run.calls) if (c.eva) { if (!c.first) put(`a${c.eva}@${c.pa}`, run); if (!c.last) put(`d${c.eva}@${c.pd}`, run); }
  for (const trip of trips) {
    if (!FAST.test(trip.key)) continue;
    const score = new Map(), dest = norm(trip.stops.findLast((s) => s.onward.length)?.onward.at(-1) || "");
    for (const s of trip.stops) for (const key of [s.pa && `a${s.eva}@${s.pa}`, s.pd && `d${s.eva}@${s.pd}`]) for (const run of due.get(key) || []) score.set(run, (score.get(run) || 0) + 2);
    for (const run of score.keys()) if (norm(run.calls.at(-1).name) === dest) score.set(run, score.get(run) + 1); // two trains, same minute: the destination decides
    const [best, second] = [...score].sort((a, b) => b[1] - a[1]);
    if (!best || best[1] < 2 || (second && second[1] === best[1])) continue; // unsure: better no tracking than the wrong train's
    trip.run = best[0];
    for (const s of trip.stops) {
      const c = trip.run.calls.find((x) => x.eva === s.eva && (x.pd === s.pd || x.pa === s.pa));
      if (!c || !c.rt) continue;
      if (s.pa) s.aa = c.aa;
      if (s.pd) s.ad = c.ad;
      s.rt = true;
      s.canc ||= c.canc;
    }
    // Stops it skips today are no longer destinations, and it may end early.
    const calls = trip.run.calls, end = calls.findLast((c) => !c.canc);
    if (!end) continue;
    const gone = new Set(calls.filter((c) => c.canc).map((c) => norm(tidy(c.name))));
    for (const s of trip.stops) if (!s.canc) s.onward = s.onward.filter((x) => !gone.has(norm(x)));
    if (end !== calls.at(-1)) trip.cut = { to: tidy(end.name), eva: end.eva, planned: tidy(calls.at(-1).name) };
  }
}

/** Where the train is: { at } standing at a stop, { from, to } between two, { start } not left yet, { end } arrived. */
export function whereIs(run, now) {
  const calls = run.calls.filter((c) => !c.canc);
  if (!calls.length) return null;
  if (now < calls[0].ad) return { start: calls[0], to: calls[1] };
  for (let i = 1; i < calls.length; i++) {
    if (now < calls[i].aa) return { from: calls[i - 1], to: calls[i] };
    if (now < calls[i].ad && i < calls.length - 1) return { at: calls[i], to: calls[i + 1] };
  }
  return { end: calls.at(-1) };
}

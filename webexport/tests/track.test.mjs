// node --test webexport/tests/track.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { delays } from "../../supabase/functions/track/core.js";
import { attach, buildRuns, whereIs } from "../../web/js/track.js";

// ---- a tiny protobuf writer, enough for a GTFS-Realtime message ----
const varint = (v) => { const out = []; let n = BigInt.asUintN(64, BigInt(v)); do { out.push(Number(n & 127n) | (n > 127n ? 128 : 0)); n >>= 7n; } while (n); return out; };
const num = (f, v) => [...varint(f * 8), ...varint(v)];
const sub = (f, bytes) => [...varint(f * 8 + 2), ...varint(bytes.length), ...bytes];
const str = (f, s) => sub(f, [...new TextEncoder().encode(s)]);
const stop = (seq, arr, dep, rel = 0) => sub(2, [...num(1, seq), ...(arr === null ? [] : sub(2, num(1, arr))), ...(dep === null ? [] : sub(3, num(1, dep))), ...num(5, rel)]);
const trip = (id, stops, rel = 0) => sub(2, [...str(1, `e${id}`), ...sub(3, [...sub(1, [...str(1, id), ...str(3, "20261222"), ...num(4, rel)]), ...stops.flat()])]);
const feed = (...trips) => new Uint8Array([...sub(1, [...str(1, "2.0"), ...num(3, 1797960000)]), ...trips.flat()]);

test("reads only wanted trips, negative delays and skipped stops", () => {
  const out = delays(feed(trip("other", [stop(0, null, 600)]), trip("a", [stop(0, null, -120), stop(1, 300, 360), stop(2, null, null, 1)]), trip("b", [], 3)), new Set(["a", "b"]));
  assert.equal(out.t, 1797960000);
  assert.deepEqual(out.d, { a: ["20261222", 0, 0, null, -2, 1, 5, 6, 2, "x", "x"], b: ["20261222", 1] });
});

const plan = {
  v: "1", days: { 20261222: 0 },
  stops: [["München Hbf", 48.1, 11.5, 1], ["Ingolstadt Hbf", 48.7, 11.4, null], ["Nürnberg Hbf", 49.4, 11, 2], ["Berlin Hbf", 52.5, 13.3, 3]],
  trips: { a: ["ICE 18", 0, 0, 10, 10, 1, 1, 50, 52, 2, 2, 80, 82, 3, 3, 250, 250] },
};
const norm = (s) => s.toLowerCase();
const ours = (key, pd) => ({ key, stops: [{ eva: 1, pa: null, aa: null, pd: pd * 60, ad: pd * 60, onward: ["Berlin Hbf"], canc: false, rt: false }] });

test("a delay carries on to later stops, and time never runs backwards", () => {
  const [run] = buildRuns(plan, { d: { a: ["20261222", 0, 0, null, 0, 1, 20, 25] } });
  assert.deepEqual(run.calls.map((c) => (c.ad - c.pd) / 60), [0, 25, 25, 25]);
  const [odd] = buildRuns(plan, { d: { a: ["20261222", 0, 1, 60, 60, 2, 0, 0] } });
  assert.ok(odd.calls.every((c, i, all) => c.ad >= c.aa && (!i || c.aa >= all[i - 1].ad)));
});

test("a train is recognised by place and time only, never guessed", () => {
  const runs = buildRuns(plan, { d: { a: ["20261222", 0, 0, null, 7] } });
  const right = ours("ICE-500", 10), wrong = ours("ICE-501", 11), regional = ours("RE-1", 10);
  attach([right, wrong, regional], runs, norm);
  assert.equal(right.run, runs[0]);
  assert.equal(right.stops[0].ad, 17 * 60);
  assert.equal(wrong.run ?? regional.run, undefined);
  const tie = ours("ICE-500", 10);
  attach([tie], [...runs, { ...runs[0] }], norm);
  assert.equal(tie.run, undefined);
});

test("knows where the train is", () => {
  const [run] = buildRuns(plan, { d: { a: ["20261222", 0, 0, null, 0, 2, "x", "x"] } });
  const at = (m) => { const w = whereIs(run, m * 60); return Object.entries(w).map(([k, c]) => `${k} ${c.name}`).join(", "); };
  assert.equal(at(5), "start München Hbf, to Ingolstadt Hbf");
  assert.equal(at(30), "from München Hbf, to Ingolstadt Hbf");
  assert.equal(at(51), "at Ingolstadt Hbf, to Berlin Hbf"); // Nürnberg is skipped today
  assert.equal(at(300), "end Berlin Hbf");
});

test("a train that ends early no longer goes to the stops it skips", () => {
  const runs = buildRuns(plan, { d: { a: ["20261222", 0, 0, null, 0, 3, "x", "x"] } }), trip = ours("ICE-500", 10);
  trip.stops[0].onward = ["Ingolstadt Hbf", "Nürnberg Hbf", "Berlin Hbf"];
  attach([trip], runs, norm);
  assert.deepEqual(trip.cut, { to: "Nürnberg Hbf", eva: 2, planned: "Berlin Hbf" });
  assert.deepEqual(trip.stops[0].onward, ["Ingolstadt Hbf", "Nürnberg Hbf"]);
});

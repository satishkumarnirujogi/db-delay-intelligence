// node --test webexport/tests/chart.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { delayChart, smooth } from "../../web/js/chart.js";

test("the curve passes through every day and never overshoots", () => {
  const pts = [[0, 100], [10, 20], [20, 90], [40, 90], [50, 5]];
  const nums = smooth(pts).match(/-?[\d.]+/g).map(Number), xy = [];
  for (let i = 0; i < nums.length; i += 2) xy.push([nums[i], nums[i + 1]]);
  assert.deepEqual(xy.filter((_, i) => i % 3 === 0), pts);
  for (let i = 0; i < pts.length - 1; i++) for (const [, y] of xy.slice(3 * i, 3 * i + 4)) assert.ok(y >= Math.min(pts[i][1], pts[i + 1][1]) && y <= Math.max(pts[i][1], pts[i + 1][1]));
});

test("draws whatever days there are", () => {
  const draw = (days) => delayChart(days, 300, { grade: () => "ok", date: String, unit: "min" });
  for (const days of [[null, null], ["x"], [3], [null, 5, "x", -2, 700]]) assert.ok(!/NaN|undefined|Infinity/.test(draw(days)), JSON.stringify(days));
  assert.equal(draw([1, "x", 2]).match(/class="off"/g).length, 1);
});

// node --test webexport/tests/verdict.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { connection, record, say, trend } from "../../web/js/verdict.js";

test("the connection verdict counts cancelled days as missed and finds a safe time", () => {
  const late = [0, 0, 0, 0, 0, 0, 0, 0, 0, 20];
  assert.deepEqual(connection(late, 10, 5, 5), { key: "sure", tone: "ok", made: 9, safe: 5 });
  assert.equal(connection(late, 20, 60, 5).key, "risky"); // ten cancelled days
  assert.equal(connection(late, 20, 60, 5).safe, null);
  assert.equal(connection([0, 0, 0, 0, 0, 0, 0, 0, 0], 9, 10, 5).key, "likely"); // too few days to be sure
  assert.equal(connection([30, 30, 30, 30, 0], 5, 10, 5).key, "unlikely");
});

test("no verdict on a train from a handful of days", () => {
  assert.equal(record([0, 0, 0], 4).key, "few");
  assert.equal(record([0, 1, 2, 3, 40], 5).key, "good");
  assert.equal(record([10, 12, 14, 16, 0], 5).key, "poor");
  assert.equal(record([10, 12, 14, 16, 0], 5).typical, 14);
});

test("only a clear shift is a trend", () => {
  const before = Array(10).fill(3);
  assert.equal(trend(before), null);
  assert.equal(trend([...before, ...Array(7).fill(6)]).key, "flat");
  assert.equal(trend([...before, ...Array(7).fill(12)]).key, "up");
  assert.equal(trend([...Array(10).fill(20), ...Array(7).fill(2)]).key, "down");
});

test("the same train always gets the same wording, with its name in it", () => {
  const a = say("good", { t: "ICE 1", s: "Köln Hbf" }, "ICE 1");
  assert.equal(a, say("good", { t: "ICE 1", s: "Köln Hbf" }, "ICE 1"));
  assert.match(a, /ICE 1.*Köln Hbf/);
});

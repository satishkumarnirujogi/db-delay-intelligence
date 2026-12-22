// node --test webexport/tests/alerts.test.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { service } from "../../supabase/functions/alerts/handler.js";
import { check } from "../../supabase/functions/alerts/rules.js";
import { b64, encrypt, unb64 } from "../../supabase/functions/alerts/webpush.js";
import { berlinDay } from "../../web/js/trips.js";

const T = Date.parse("2026-12-22T10:00:00+01:00") / 1000, at = (m) => T + m * 60, HANNOVER = 8000152;
const stop = (o) => ({ eva: HANNOVER, pa: null, aa: null, pd: null, ad: null, plat: "7", newPlat: null, canc: false, rt: true, onward: [], ...o });
const trip = (key, s, more = {}) => ({ key, label: key.replace("-", " "), stops: [stop(s)], ...more });
const alert = (kind, more) => ({ id: "1", kind, key: "ICE-1", eva: HANNOVER, lang: "en", days: [1, 2, 3, 4, 5], state: null, ...more });
/** Plays the alert minute by minute through several situations, keeping its state like the job does. */
function play(a, steps) {
  return steps.map(([minute, trips]) => { const x = check(a, trips, at(minute)); if (x) a.state = x.state; return x ? `${x.message.title} | ${x.message.body}` : null; });
}

test("train alert: speaks once, again when it matters, and when the train catches up", () => {
  const late = (m) => [trip("ICE-1", { pd: at(42), ad: at(42 + m) })];
  assert.deepEqual(play(alert("train"), [[-30, late(20)], [0, late(9)], [1, late(20)], [2, late(20)], [3, late(26)], [4, late(31)], [5, late(4)], [6, late(0)], [7, late(0)]]), [
    null, null, "ICE 1 is 20 min late | Leaves Hannover Hbf at 11:02 instead of 10:42.", null, null,
    "ICE 1: delay is now 31 min | Leaves Hannover Hbf at 11:13 instead of 10:42.", "ICE 1: delay is now 4 min | Leaves Hannover Hbf at 10:46 instead of 10:42.", null, null]);
  const back = alert("train", { state: { date: "2026-12-22", what: "late", late: 20 } });
  assert.match(play(back, [[5, late(0)]])[0], /back on time/);
});

test("train alert: cancelled, ending early here, then running after all", () => {
  const gone = [trip("ICE-1", { pd: at(90), ad: at(90), canc: true })], runs = [trip("ICE-1", { pd: at(90), ad: at(92) })];
  assert.deepEqual(play(alert("train"), [[0, gone], [1, gone], [40, runs]]), ["ICE 1 is cancelled today | It won't leave Hannover Hbf at 11:30.", null, "ICE 1 is running after all | Leaves Hannover Hbf at 11:32."]);
  assert.match(play(alert("train"), [[0, [trip("ICE-1", { pd: at(30), ad: at(30) }, { cut: { eva: HANNOVER } })]]])[0], /cancelled/);
});

test("only on the chosen days, and a new day starts fresh", () => {
  const trips = [trip("ICE-1", { pd: at(30), ad: at(60) })]; // 22 December 2026 is a Tuesday
  assert.equal(berlinDay(T).wd, 2);
  assert.equal(play(alert("train", { days: [6, 7] }), [[0, trips]])[0], null);
  assert.equal(play(alert("train", { days: null, date: "2026-12-23" }), [[0, trips]])[0], null);
  assert.ok(play(alert("train", { days: null, date: "2026-12-22" }), [[0, trips]])[0]);
  assert.ok(play(alert("train", { state: { date: "2026-12-21", what: "late", late: 30 } }), [[0, trips]])[0]);
});

test("connection alert: warns, names the next train to the same place, and gives the all-clear", () => {
  const world = (m) => [
    trip("ICE-1", { pa: at(30), aa: at(30 + m) }), trip("ICE-2", { pd: at(42), ad: at(42), onward: ["Fulda", "München Hbf"] }),
    trip("ICE-3", { pd: at(50), ad: at(50), onward: ["Berlin Hbf"] }), trip("ICE-4", { pd: at(90), ad: at(95), onward: ["München Hbf"] })];
  const a = alert("change", { next: "ICE-2", to: "München Hbf" });
  assert.deepEqual(play(a, [[0, world(0)], [1, world(9)], [2, world(9)], [3, world(14)], [4, world(6)], [5, world(2)]]), [
    null, "Tight change in Hannover Hbf: 3 min | ICE 1 arrives at 10:39, ICE 2 leaves at 10:42. Next train to München Hbf: ICE 4 at 11:35.", null,
    "You'll probably miss ICE 2 | ICE 1 reaches Hannover Hbf at 10:44, ICE 2 leaves at 10:42. Next train to München Hbf: ICE 4 at 11:35.", null,
    "Your change in Hannover Hbf looks fine again | 10 min between ICE 1 and ICE 2."]);
  const off = world(0); off[1].stops[0].canc = true;
  assert.match(play(alert("change", { next: "ICE-2", to: "München Hbf" }), [[0, off]])[0], /^ICE 2 is cancelled .*ICE 4 at 11:35/);
  const both = world(14); both[1].stops[0].ad = at(58); // the onward train is late too: no reason to worry
  assert.equal(play(alert("change", { next: "ICE-2" }), [[0, both]])[0], null);
});

test("arrival alert: at the chosen moment, and again if it slips", () => {
  const w = (m) => [trip("ICE-1", { pa: at(30), aa: at(30 + m) })], a = alert("arrive", { lead: 15 });
  assert.deepEqual(play(a, [[10, w(8)], [23, w(8)], [24, w(8)], [25, w(14)], [45, w(14)]]), [
    null, "ICE 1 arrives in 15 min | Hannover Hbf at 10:38, 8 min late. Platform 7.", null, "ICE 1 arrives later: 10:44 | Hannover Hbf, 14 min late. Platform 7.", null]);
  assert.match(play(alert("arrive", { lead: 15, lang: "de" }), [[20, w(0)]])[0], /kommt in 10 Min\. an \| Hannover Hbf um 10:30\. Gleis 7\./);
});

test("encryption matches the example in RFC 8291", async () => {
  const mine = unb64("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8"), P = { name: "ECDH", namedCurve: "P-256" };
  const jwk = { kty: "EC", crv: "P-256", x: b64(mine.slice(1, 33)), y: b64(mine.slice(33)), d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" };
  const pair = { publicKey: await crypto.subtle.importKey("raw", mine, P, true, []), privateKey: await crypto.subtle.importKey("jwk", jwk, P, false, ["deriveBits"]) };
  const out = await encrypt({ p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" }, "When I grow up, I want to be a watermelon", unb64("DGv6ra1nlYgDCS1FRnbzlw"), pair);
  assert.equal(b64(out), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

// ---- the whole way: a phone subscribes, the job runs, the phone decrypts what arrives ----
async function phone() {
  const P = { name: "ECDH", namedCurve: "P-256" }, pair = await crypto.subtle.generateKey(P, true, ["deriveBits"]), auth = crypto.getRandomValues(new Uint8Array(16));
  const mine = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)), text = new TextEncoder();
  const hkdf = async (secret, salt, info, n) => new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]), n * 8));
  const read = async (body) => {
    const salt = body.subarray(0, 16), theirs = body.subarray(21, 86);
    const shared = await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", theirs, P, false, []) }, pair.privateKey, 256);
    const secret = await hkdf(shared, auth, Buffer.concat([text.encode("WebPush: info\0"), mine, theirs]), 32);
    const key = await crypto.subtle.importKey("raw", await hkdf(secret, salt, text.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["decrypt"]);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: await hkdf(secret, salt, text.encode("Content-Encoding: nonce\0"), 12) }, key, body.subarray(86)));
    return JSON.parse(new TextDecoder().decode(plain.subarray(0, plain.lastIndexOf(2))));
  };
  return { keys: { p256dh: b64(mine), auth: b64(auth) }, read };
}

test("subscribe, get the message, unsubscribe; strangers and bad input are refused", async (t) => {
  const inbox = [], me = await phone();
  let status = 201;
  const server = createServer(async (req, res) => { const c = []; for await (const x of req) c.push(x); inbox.push([await me.read(Buffer.concat(c)), req.headers.authorization]); res.writeHead(status).end(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  let rows = [], setup;
  const store = {
    setup: async (make) => (setup ??= { keys: await make(), runKey: "secret" }), claim: async () => true, all: async () => rows, of: async (e) => rows.filter((r) => r.endpoint === e), count: async () => rows.length,
    add: async (r) => { rows.push(r); }, save: async (id, state) => { rows.find((r) => r.id === id).state = state; }, remove: async (e, id) => { rows = rows.filter((r) => r.endpoint !== e || r.id !== id); },
    forget: async (e) => { rows = rows.filter((r) => r.endpoint !== e); }, expire: async (d) => { rows = rows.filter((r) => !r.date || r.date >= d); },
  };
  const live = { t: T, loaded: T, trips: [{ k: "ICE-1", l: "ICE 1", r: ["Berlin Hbf"], s: [[HANNOVER, null, null, at(30), at(50), "7", null, 0, 1, null, null, 1]] }] };
  const make = (services) => service({ store, load: async () => [live, null, null], clock: () => T, pause: 0, ...(services ? { services } : {}) });
  const handle = make([/^127\.0\.0\.1$/]), sub = { endpoint: `http://127.0.0.1:${server.address().port}/me`, keys: me.keys };
  const post = async (h, body, headers = {}) => { const r = await h(new Request("http://x", { method: "POST", headers, body: JSON.stringify(body) })); return [r.status, await r.json()]; };
  const wish = { kind: "train", key: "ICE-1", eva: HANNOVER, days: [2], lang: "en" }, run = () => post(handle, {}, { "x-run-key": "secret" });

  const [ok, made] = await post(handle, { do: "add", sub, alert: wish, label: "ICE 1" });
  assert.equal(ok, 200);
  assert.equal(inbox[0][0].title, "Alert is on: ICE 1");
  assert.match(inbox[0][1], /^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
  await post(handle, { do: "add", sub, alert: wish });
  assert.equal(rows.length, 1); // the same wish twice is one alert

  assert.equal((await run())[1].sent, 1);
  assert.equal(inbox[1][0].title, "ICE 1 is 20 min late");
  assert.equal(inbox[1][0].url, "#/train/ICE-1");
  assert.equal((await run())[1].sent, 0);

  assert.equal((await post(handle, {}, { "x-run-key": "guess" }))[0], 403);
  assert.equal((await post(make(), { do: "add", sub, alert: wish }))[1].error, "address"); // not a real push service
  for (const bad of [{ ...wish, eva: 1 }, { ...wish, days: [9] }, { ...wish, kind: "x" }, { ...wish, key: "<b>" }, { ...wish, kind: "change" }, { ...wish, days: null, date: "2020-01-01" }]) assert.equal((await post(handle, { do: "add", sub, alert: bad }))[0], 400);
  assert.equal((await post(handle, { do: "list", endpoint: sub.endpoint }))[1].alerts[0].auth, undefined);
  await post(handle, { do: "remove", endpoint: "https://someone.else", id: made.alert.id });
  assert.equal(rows.length, 1);
  await post(handle, { do: "remove", endpoint: sub.endpoint, id: made.alert.id });
  assert.equal(rows.length, 0);

  await post(handle, { do: "add", sub, alert: wish, quiet: true });
  status = 500; assert.equal((await run())[1].failed, 1); assert.equal(rows[0].state, null); // tried again later
  live.loaded = T - 3600; assert.equal((await run())[1].old, true); live.loaded = T;
  status = 410; for (let i = 0; i < 4; i++) await run();
  assert.equal(rows[0].state.lost, 4); // rejected, but it may work again
  status = 201; await run(); assert.equal(rows[0].state.lost, undefined); assert.equal(rows[0].state.late, 20); // it did, and the message arrived
  rows[0].state = null; status = 410; for (let i = 0; i < 5; i++) await run();
  assert.equal(rows.length, 0); // five times in a row: the phone is gone
  assert.deepEqual(await post(handle, { do: "add", sub, alert: wish }), [502, { error: "gone" }]);
  assert.equal(rows.length, 0);
});

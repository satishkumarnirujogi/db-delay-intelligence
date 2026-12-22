// The alert service: phones add and remove alerts, a job checks them all once a minute.
// It stores the push address, the train and the station. No name, no email, no account.
import { berlinDay, byEva, readTrips } from "../../../web/js/trips.js";
import { MAX_AGE } from "../../../web/js/track.js";
import { check, message } from "./rules.js";
import { newKeys, push } from "./webpush.js";

const PER_PHONE = 20, TOTAL = 5000, LOST = 5, CONTACT = "https://zugpuls.vercel.app";
// We only ever call real push services, never an address a visitor made up.
const SERVICES = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /\.push\.apple\.com$/, /\.notify\.windows\.com$/];
const HEADERS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const reply = (body, status = 200) => Response.json(body, { status, headers: HEADERS });
class Refused extends Error {}

function readSub(sub, services) {
  let url;
  try { url = new URL(sub.endpoint); } catch { throw new Refused("address"); }
  if (sub.endpoint.length > 1000 || !services.some((x) => x.test(url.hostname)) || (services === SERVICES && (url.protocol !== "https:" || url.port))) throw new Refused("address");
  if (!/^[\w-]{87}=?$/.test(sub.keys?.p256dh) || !/^[\w-]{22}(==)?$/.test(sub.keys?.auth)) throw new Refused("keys");
  return { endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth };
}
const isKey = (x) => typeof x === "string" && /^[\p{L}\p{N}_. -]{1,40}$/u.test(x);
function readAlert(a, today) {
  const once = typeof a?.date === "string" && /^\d{4}-\d\d-\d\d$/.test(a.date), days = Array.isArray(a?.days) ? [...new Set(a.days)].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort() : [];
  if (!["train", "change", "arrive"].includes(a?.kind) || !isKey(a.key) || !byEva.has(a.eva) || (once ? a.date < today : !days.length)) throw new Refused("alert");
  if (a.kind === "change" && (!isKey(a.next) || a.next === a.key)) throw new Refused("alert");
  return {
    kind: a.kind, key: a.key, eva: a.eva, lang: a.lang === "de" ? "de" : "en", date: once ? a.date : null, days: once ? null : days,
    next: a.kind === "change" ? a.next : null, to: a.kind === "change" && typeof a.to === "string" ? a.to.slice(0, 80) : null, lead: a.kind === "arrive" ? Math.max(5, Math.min(60, Math.round(+a.lead) || 15)) : null,
  };
}
const shown = ({ id, kind, key, eva, date, days, next, to, lead }) => ({ id, kind, key, eva, date, days, next, to, lead });

/** store: where alerts live. load: returns [live, plan, track]. services: other push services, for tests. */
export function service({ store, load, services = SERVICES, clock = () => Date.now() / 1000, pause = 1500 }) {
  let setup = null;
  const settings = async () => (setup ??= await store.setup(newKeys));

  async function run() {
    const now = clock(), today = berlinDay(now).date, count = { alerts: 0, sent: 0, failed: 0 };
    await store.expire(berlinDay(now - 86400).date);
    const alerts = await store.all();
    count.alerts = alerts.length;
    if (!alerts.length) return count;
    const [live, plan, track] = await load();
    if (now - live.loaded > 2400) return { ...count, old: true }; // stale delays: say nothing rather than something wrong
    const trips = readTrips(live, plan, track && plan?.v === track.v && now - track.t < MAX_AGE ? track : null);
    const { keys } = await settings(), due = alerts.flatMap((alert) => { const x = check(alert, trips, now); return x ? [{ alert, ...x }] : []; });
    const one = async ({ alert, message: m, state }) => {
      const { ok, gone, why } = await push(alert, m, keys, CONTACT);
      if (ok) { count.sent++; return store.save(alert.id, { ...state, lost: undefined }); }
      count.failed++; // tried again next minute
      console.error(`${alert.kind} alert not delivered: ${why}`);
      if (!gone) return;
      // Push services sometimes reject an address that works a moment later, so one "gone" is not enough.
      const lost = (alert.state?.lost ?? 0) + 1;
      return lost >= LOST ? store.forget(alert.endpoint) : store.save(alert.id, { ...alert.state, lost });
    };
    for (let i = 0; i < due.length; i += 20) await Promise.all(due.slice(i, i + 20).map(one));
    return { ...count, today };
  }

  /** The first message. Returns null when delivered, otherwise what to tell the browser. */
  async function hello(row, name) {
    let last;
    for (let i = 1; i <= 3; i++) {
      last = await push(row, message(row, "on", { t: name }), (await settings()).keys, CONTACT);
      if (last.ok) return null;
      console.error(`first message, try ${i}: ${last.why}`);
      if (i < 3) await new Promise((r) => setTimeout(r, pause * i));
    }
    return last.gone ? "gone" : "push"; // gone: the browser should get itself a new address
  }

  return async (request) => {
    try {
      if (request.method === "OPTIONS") return new Response(null, { headers: HEADERS });
      if (request.method === "GET") return reply({ key: (await settings()).keys.public });
      if (request.headers.get("x-run-key")) {
        if (request.headers.get("x-run-key") !== (await settings()).runKey) return reply({ error: "no" }, 403);
        return reply((await store.claim(clock())) ? await run() : { skipped: true });
      }
      const raw = await request.text();
      if (raw.length > 4000) throw new Refused("size");
      let b;
      try { b = JSON.parse(raw); } catch { throw new Refused("json"); }
      if (b?.do === "add") {
        const sub = readSub(b.sub ?? {}, services), alert = readAlert(b.alert, berlinDay(clock()).date), mine = await store.of(sub.endpoint);
        const same = mine.find((x) => JSON.stringify({ ...shown(x), id: 0 }) === JSON.stringify({ ...shown(alert), id: 0 }));
        if (same) return reply({ alert: shown(same) });
        if (mine.length >= PER_PHONE || (await store.count()) >= TOTAL) return reply({ error: "full" }, 409);
        const row = { id: crypto.randomUUID(), ...sub, ...alert, state: null };
        // A first message right away: if it can't be delivered, the visitor hears it now and not on the platform.
        const error = b.quiet ? null : await hello(row, String(b.label ?? alert.key).slice(0, 40));
        if (error) return reply({ error }, 502);
        await store.add(row);
        return reply({ alert: shown(row) });
      }
      if (typeof b?.endpoint !== "string") throw new Refused("address");
      if (b.do === "list") return reply({ alerts: (await store.of(b.endpoint)).map(shown) });
      if (b.do === "remove") { await store.remove(b.endpoint, String(b.id)); return reply({ ok: true }); }
      throw new Refused("do");
    } catch (e) {
      if (e instanceof Refused) return reply({ error: e.message }, 400);
      console.error(e);
      return reply({ error: "failed" }, 500);
    }
  };
}

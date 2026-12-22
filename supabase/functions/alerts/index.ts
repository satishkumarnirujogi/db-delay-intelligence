// Train alerts. Needs no secrets of its own: Supabase provides both variables, sql/090_alerts.sql the tables and the schedule.
import { service } from "./handler.js";

const URL_ = Deno.env.get("SUPABASE_URL")!, KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const q = encodeURIComponent;

async function db(path: string, method = "GET", body?: unknown, prefer = "return=minimal") {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { method, headers: { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json", Prefer: prefer }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} ${path.split("?")[0]}: ${r.status} ${await r.text()}`);
  const text = await r.text();
  return { rows: text ? JSON.parse(text) : [], range: r.headers.get("content-range") };
}

const store = {
  async setup(newKeys: () => Promise<unknown>) {
    let row = (await db("alert_setup?select=keys,run_key")).rows[0];
    if (!row.keys) { // first call ever: make our own signing keys; if two calls race, the first one wins
      await db("alert_setup?keys=is.null", "PATCH", { keys: await newKeys() });
      row = (await db("alert_setup?select=keys,run_key")).rows[0];
    }
    return { keys: row.keys, runKey: row.run_key };
  },
  async claim(now: number) {
    const iso = (s: number) => new Date(s * 1000).toISOString();
    return (await db(`alert_setup?last_run=lt.${q(iso(now - 40))}`, "PATCH", { last_run: iso(now) }, "return=representation")).rows.length > 0;
  },
  async all() {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const { rows } = await db(`alerts?select=*&order=id&limit=1000&offset=${from}`);
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  },
  of: async (endpoint: string) => (await db(`alerts?select=*&order=created_at&endpoint=eq.${q(endpoint)}`)).rows,
  count: async () => +((await db("alerts?select=id&limit=1", "GET", undefined, "count=exact")).range?.split("/")[1] ?? 0),
  add: (row: unknown) => db("alerts", "POST", row),
  save: (id: string, state: unknown) => db(`alerts?id=eq.${q(id)}`, "PATCH", { state }),
  remove: (endpoint: string, id: string) => db(`alerts?id=eq.${q(id)}&endpoint=eq.${q(endpoint)}`, "DELETE"),
  forget: (endpoint: string) => db(`alerts?endpoint=eq.${q(endpoint)}`, "DELETE"),
  expire: (before: string) => db(`alerts?date=lt.${before}`, "DELETE"),
};

const file = async (name: string) => {
  const r = await fetch(`${URL_}/storage/v1/object/public/site/${name}?m=${Math.floor(Date.now() / 30000)}`);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.json();
};
const load = () => Promise.all([file("live.json"), file("plan.json").catch(() => null), file("track.json").catch(() => null)]);

Deno.serve(service({ store, load }));

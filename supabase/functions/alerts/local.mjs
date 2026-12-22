// node supabase/functions/alerts/local.mjs: the alert service on this computer, for http://localhost:8620.
// Real alerts from real delays, but nothing touches Supabase's database. Also keeps the preview's live data fresh.
import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { service } from "./handler.js";

const SITE = "https://cfictjtkdxezatyznkcp.supabase.co/storage/v1/object/public/site", DATA = new URL("../../../web/data/", import.meta.url), FILE = join(tmpdir(), "zugpuls-alerts.json");
const box = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { setup: null, rows: [] };
const keep = () => writeFileSync(FILE, JSON.stringify(box));
const store = {
  async setup(newKeys) { box.setup ??= { keys: await newKeys(), runKey: crypto.randomUUID() }; keep(); return box.setup; },
  claim: async () => true, all: async () => box.rows, of: async (e) => box.rows.filter((r) => r.endpoint === e), count: async () => box.rows.length,
  add: async (r) => { box.rows.push(r); keep(); }, save: async (id, state) => { const r = box.rows.find((x) => x.id === id); if (r) r.state = state; keep(); },
  remove: async (e, id) => { box.rows = box.rows.filter((r) => r.endpoint !== e || r.id !== id); keep(); }, forget: async (e) => { box.rows = box.rows.filter((r) => r.endpoint !== e); keep(); },
  expire: async (day) => { box.rows = box.rows.filter((r) => !r.date || r.date >= day); keep(); },
};
const file = async (name) => {
  const text = await (await fetch(`${SITE}/${name}?m=${Date.now()}`)).text(), data = JSON.parse(text);
  writeFileSync(new URL(name, DATA), text);
  return data;
};
let files = null;
const handle = service({ store, load: async () => files });

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const r = await handle(new Request(`http://localhost${req.url}`, { method: req.method, headers: req.headers, body: ["GET", "HEAD", "OPTIONS"].includes(req.method) ? undefined : Buffer.concat(chunks) }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(await r.text());
}).listen(8621, "127.0.0.1", () => console.log("alerts on http://localhost:8621"));

const tick = async () => {
  try {
    files = await Promise.all(["live.json", "plan.json", "track.json"].map(file));
    const { runKey } = await store.setup((await import("./webpush.js")).newKeys);
    console.log(new Date().toISOString().slice(11, 19), await (await handle(new Request("http://localhost", { method: "POST", headers: { "x-run-key": runKey } }))).text());
  } catch (e) { console.log("check failed:", e.message); }
};
tick();
setInterval(tick, 60000);

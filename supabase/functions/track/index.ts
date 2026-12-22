// Runs once a minute (sql/080_track_cron.sql): live delays of our long-distance trains -> track.json in the public bucket.
// Needs no secrets of its own: Supabase provides SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
import { delays } from "./core.js";

const FEED = "https://realtime.gtfs.de/realtime-free.pb"; // gtfs.de / DELFI e.V., CC BY-SA 4.0
const SITE = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/public/site`;
const TARGET = `${Deno.env.get("SUPABASE_URL")}/storage/v1/object/site/track.json`;
const KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PAUSE = 40; // seconds: the address is public, so extra calls must cost next to nothing

const minute = () => Math.floor(Date.now() / 60000);

Deno.serve(async () => {
  try {
    const last = await fetch(`${SITE}/track.json?h=${Date.now()}`, { method: "HEAD" });
    const age = (Date.now() - Date.parse(last.headers.get("last-modified") ?? "")) / 1000;
    if (last.ok && age < PAUSE) return Response.json({ skipped: `updated ${Math.round(age)} s ago` });

    const planReply = await fetch(`${SITE}/plan.json?m=${minute()}`);
    if (!planReply.ok) throw new Error(`plan.json: ${planReply.status}`);
    const plan = await planReply.json();
    const feed = await fetch(FEED, { signal: AbortSignal.timeout(20000) });
    if (!feed.ok) throw new Error(`feed: ${feed.status}`);
    const out = delays(new Uint8Array(await feed.arrayBuffer()), new Set(Object.keys(plan.trips)));

    const saved = await fetch(TARGET, {
      method: "POST",
      headers: { Authorization: `Bearer ${KEY}`, apikey: KEY, "Content-Type": "application/json", "Cache-Control": "max-age=20", "x-upsert": "true" },
      body: JSON.stringify({ ...out, v: plan.v }),
    });
    if (!saved.ok) throw new Error(`save: ${saved.status}`);
    return Response.json({ trains: Object.keys(out.d).length, feed: out.t });
  } catch (e) {
    console.error(e);
    return Response.json({ error: "update failed" }, { status: 502 }); // the site falls back to its 10-minute data
  }
});

// Local stand-in for supabase/functions/track:  node webexport/track_local.mjs web/data
import { readFileSync, writeFileSync } from "node:fs";
import { delays } from "../supabase/functions/track/core.js";

const dir = process.argv[2];
const plan = JSON.parse(readFileSync(`${dir}/plan.json`, "utf8"));
const buf = new Uint8Array(process.argv[3] ? readFileSync(process.argv[3]) : await (await fetch("https://realtime.gtfs.de/realtime-free.pb")).arrayBuffer());
const t0 = performance.now(), cpu = process.cpuUsage(), out = delays(buf, new Set(Object.keys(plan.trips))), used = process.cpuUsage(cpu);
writeFileSync(`${dir}/track.json`, JSON.stringify({ ...out, v: plan.v }));
console.log(`${Object.keys(out.d).length} trains, feed ${Math.round(Date.now() / 1000 - out.t)} s old, read in ${Math.round(performance.now() - t0)} ms (cpu ${Math.round(used.user / 1000)} ms)`);

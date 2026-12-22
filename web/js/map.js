/* global maplibregl */
import { STATIONS, byEva, destOf, grade, hourRate, legs, live, loadRails, marks, now, pointAt, progress, rateGrade, trackOf } from "./data.js";
import { esc, t } from "./i18n.js";

const GERMANY = [[5.9, 47.6], [14.6, 54.1]];
const HORIZON = 7200; // the player covers the next two hours
const dark = matchMedia("(prefers-color-scheme: dark)");
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const BERLIN = STATIONS.filter((s) => s.city === "Berlin");
// Köln and Düsseldorf are 35 km apart: hang their labels away from each other.
const ANCHOR = { 8000207: "top", 8000085: "bottom", 8011102: "bottom", 8011113: "top", 8010255: "left", 8010404: "right", 8010205: "right", 8010085: "left" };

let map, go, rails = null, ready = false, segs = [], pins = [], berlinPin, offset = 0, playing = false, selected = null, picked = null, last = 0, tip;
const wide = () => innerWidth > 820;
const pad = () => (wide() ? { top: 70, bottom: 165, left: 60, right: 60 } : { top: 34, bottom: 74, left: 40, right: 40 });
const colour = (l) => (l === null ? "#8a91a3" : { ok: "#1f9d6b", late: "#e08a00", bad: "#d8382e" }[grade(l)]);
const style = () => `https://tiles.openfreemap.org/styles/${dark.matches ? "dark" : "positron"}`;
const move = (o) => ({ duration: calm.matches ? 0 : 900, ...o });

export function initMap(navigate) {
  go = navigate;
  if (!window.maplibregl) return failed();
  try {
    map = new maplibregl.Map({
      container: "map", style: style(), bounds: GERMANY, fitBoundsOptions: { padding: pad() }, maxBounds: [[-4, 43], [25, 58.5]],
      minZoom: 3.6, maxZoom: 13, attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
    });
  } catch { return failed(); } // no WebGL
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), wide() ? "bottom-right" : "top-left");
  // Phones: show the map credit first, then fold it into its (i) button so it doesn't cover the map.
  if (!wide()) map.once("idle", () => setTimeout(() => { const a = document.querySelector(".maplibregl-ctrl-attrib"); a?.classList.remove("maplibregl-compact-show"); a?.removeAttribute("open"); }, 5000));
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: "tip", offset: 10 });
  for (const s of STATIONS) pins.push(pin(s, s.city === "Berlin" ? s.name.replace("Berlin ", "").replace("Berlin-", "") : s.city, () => go(`#/station/${s.eva}`)));
  berlinPin = pin({ eva: 0, lat: 52.52, lon: 13.37 }, "Berlin", () => map.fitBounds([[13.17, 52.46], [13.46, 52.56]], move({ padding: pad() })));
  map.on("zoom", cluster);
  map.on("style.load", layers);
  dark.addEventListener("change", () => map.setStyle(style()));
  map.on("mousemove", "trains", (e) => {
    const f = e.features[0].properties;
    map.getCanvas().style.cursor = "pointer";
    tip.setLngLat(e.lngLat).setHTML(`${esc(f.label)} ${esc(t("to", { d: f.dest }))}<br>${f.late === "" ? esc(t("planned")) : f.late > 0 ? esc(t("minLate", { m: f.late })) : esc(t("ontime"))}`).addTo(map);
  });
  map.on("mouseleave", "trains", () => { map.getCanvas().style.cursor = ""; tip.remove(); });
  map.on("click", (e) => { // a generous target: dots are small, fingers are not
    if (!map.getLayer("trains")) return;
    const r = 14, hit = map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ["trains"] })[0];
    if (hit) go(`#/train/${encodeURIComponent(hit.properties.key)}`);
  });
  cluster();
  requestAnimationFrame(frame);
  loadRails().then((r) => { rails = r; drawRails(); if (live) refreshMap(); drawRoute(); }).catch(() => {}); // without it: straight lines
}

function failed() {
  document.getElementById("map").innerHTML = `<p class="pad" style="padding-top:20px">${esc(t("mapErr"))}</p>`;
}

function pin(s, name, onClick) {
  const el = document.createElement("button");
  el.className = "pin";
  el.innerHTML = `<i></i><span>${esc(name)}</span><b class="num"></b>`;
  el.addEventListener("click", (e) => { e.stopPropagation(); onClick(); });
  const a = ANCHOR[s.eva] || "center";
  const marker = new maplibregl.Marker({ element: el, anchor: a }).setLngLat([s.lon, s.lat]).addTo(map);
  return { s, el, marker };
}

function cluster() {
  const near = map.getZoom() > 8.6;
  for (const p of pins) if (p.s.city === "Berlin") p.el.style.display = near ? "" : "none";
  berlinPin.el.style.display = near ? "none" : "";
  document.getElementById("map").classList.toggle("far", map.getZoom() < 5.6);
}

function layers() {
  // Our station labels already name these cities; the base map's copies would peek out behind them.
  const ours = [...new Set(STATIONS.map((x) => x.city)), "Frankfurt am Main"];
  for (const l of map.getStyle().layers) if (l["source-layer"] === "place" && l.type === "symbol" && /city|town/.test(l.id)) map.setFilter(l.id, ["all", l.filter ?? true, ["!", ["in", ["get", "name"], ["literal", ours]]]]);
  const empty = { type: "FeatureCollection", features: [] };
  // A rail map: roads only appear once you're close enough to look for the station entrance.
  for (const l of map.getStyle().layers) if (l["source-layer"] === "transportation" && !/rail/.test(l.id)) map.setLayerZoomRange(l.id, Math.max(11, l.minzoom ?? 0), l.maxzoom ?? 24);
  const under = map.getStyle().layers.find((l) => l.type === "symbol")?.id; // tracks go below place names
  const ink = dark.matches ? "#a3b0f2" : "#5a6bb0";
  map.addSource("net", { type: "geojson", data: empty });
  map.addSource("lines", { type: "geojson", data: empty });
  const thick = (a, b) => ["interpolate", ["linear"], ["zoom"], 4, a, 10, b];
  map.addLayer({ id: "net", type: "line", source: "net", paint: { "line-color": ink, "line-opacity": 0.45, "line-width": thick(0.6, 1.8) } }, under);
  map.addLayer({ id: "lines", type: "line", source: "lines", layout: { "line-join": "round" }, paint: { "line-color": ink, "line-opacity": 0.85, "line-width": thick(1.3, 2.6) } }, under);
  map.addSource("route", { type: "geojson", data: empty });
  map.addSource("trains", { type: "geojson", data: empty });
  map.addLayer({ id: "route", type: "line", source: "route", layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": dark.matches ? "#a9b8ff" : "#1c2f8a", "line-width": 4 } });
  map.addSource("calls", { type: "geojson", data: empty });
  map.addLayer({ id: "calls", type: "circle", source: "calls", paint: { "circle-radius": 3.5, "circle-color": dark.matches ? "#11152a" : "#ffffff", "circle-stroke-width": 2, "circle-stroke-color": dark.matches ? "#a9b8ff" : "#1c2f8a" } });
  map.addLayer({
    id: "trains", type: "circle", source: "trains",
    paint: {
      "circle-color": ["get", "colour"], "circle-stroke-color": dark.matches ? "#11152a" : "#ffffff",
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, ["case", ["get", "on"], 7, 3.4], 9, ["case", ["get", "on"], 10, 6.5]],
      "circle-stroke-width": ["case", ["get", "on"], 3, 1], "circle-opacity": ["case", ["get", "dim"], 0.25, 1], "circle-stroke-opacity": ["case", ["get", "dim"], 0.25, 1],
    },
  });
  ready = true;
  drawRails();
  drawRoute();
  draw();
}

export function refreshMap() { // new live data
  segs = live.trips.flatMap((trip) => legs(trip).flatMap((leg) => { const track = trackOf(leg); return track ? [{ trip, leg, track, ms: marks(leg, track) }] : []; }));
  if (!map) return;
  const paint = (p, evas) => {
    const r = hourRate(evas);
    p.el.querySelector("i").className = `dot-${rateGrade(r.p)}`;
    p.el.querySelector("b").textContent = r.p === null ? "" : `${r.p}%`;
    p.el.setAttribute("aria-label", `${p.s.name || "Berlin"}${r.p === null ? "" : `, ${r.p}% ${t("onTimeHour")}`}`);
  };
  for (const p of pins) paint(p, [p.s.eva]);
  paint(berlinPin, BERLIN.map((s) => s.eva));
  // keep the open train selected when its data is replaced
  if (selected) { selected = live.trips.find((x) => x.key === selected.key && x.stops[0].pd === selected.stops[0].pd) || null; drawRoute(); }
  draw();
}

const shape = (type, coordinates) => ({ type: "Feature", properties: {}, geometry: { type, coordinates } });
function drawRails() {
  if (!ready || !rails) return;
  map.getSource("net")?.setData(shape("MultiLineString", rails.net));
  map.getSource("lines")?.setData(shape("MultiLineString", [...rails.paths.map((p) => p.pts), ...rails.hops.values()]));
}
function draw() {
  if (!ready) return;
  const at = now() + offset, features = [];
  for (const { trip, track, ms, leg: [, , dep, arr] } of segs) {
    if (at < dep || at > arr) continue;
    const { share, late } = progress(ms, at);
    features.push({
      type: "Feature", geometry: { type: "Point", coordinates: pointAt(track, share) },
      properties: { key: trip.key, label: trip.label, dest: destOf(trip), late: late ?? "", colour: colour(late), on: trip === selected, dim: !!selected && trip !== selected },
    });
  }
  map.getSource("trains")?.setData({ type: "FeatureCollection", features });
}

function drawRoute() {
  if (!ready) return;
  const ls = (selected ? legs(selected) : []).map((l) => [l, trackOf(l)]).filter(([, track]) => track);
  map.getSource("route")?.setData({ type: "FeatureCollection", features: ls.map(([, track]) => shape("LineString", track.pts)) });
  map.getSource("calls")?.setData({ type: "FeatureCollection", features: ls.flatMap(([l]) => [...(l[6] || []), ...(l[7] || [])]).filter((c) => !c.eva && !c.canc).map((c) => shape("Point", [c.lon, c.lat])) });
}

let drawn = 0;
function frame(ts) {
  if (playing) {
    offset += ((ts - last) / 1000) * (HORIZON / 24); // two hours in 24 seconds
    if (offset >= HORIZON) { offset = HORIZON; playing = false; renderPlayer(); }
    syncPlayer();
  }
  last = ts;
  if (ts - drawn > (playing ? 40 : 1000)) { drawn = ts; draw(); if (!playing) syncPlayer(); }
  requestAnimationFrame(frame);
}

// ---- what the open page wants to see ----
export function showAll() { select(null, null); map?.fitBounds(GERMANY, move({ padding: pad() })); }
export function showStation(eva) {
  select(null, new Set([eva]));
  const s = byEva.get(eva);
  map?.flyTo(move({ center: [s.lon, s.lat], zoom: s.city === "Berlin" ? 10 : 7.6, padding: { top: 0, bottom: 0, left: 0, right: 0 } }));
}
export function showStations(evas) {
  select(null, new Set(evas));
  if (map && evas.length) fit(evas);
}
export function showTrain(trip, evas) {
  const ls = trip ? legs(trip) : [], on = trip ? [...new Set(ls.flatMap(([a, b]) => [a, b]).concat(trip.stops.map((s) => s.eva)))].filter(Boolean) : evas;
  select(trip, new Set(on));
  if (map && on.length) fit(on, ls.filter((l) => l[7] && trackOf(l)).flatMap((l) => l[7]));
}
function fit(evas, more = []) {
  const b = new maplibregl.LngLatBounds();
  for (const e of evas) b.extend([byEva.get(e).lon, byEva.get(e).lat]);
  for (const c of more) b.extend([c.lon, c.lat]);
  map.fitBounds(b, move({ padding: pad(), maxZoom: evas.length + more.length > 1 ? 9.5 : 7.6 }));
}
function select(trip, evas) {
  selected = trip; picked = evas;
  if (!map) return;
  const berlinOn = !picked || BERLIN.some((s) => picked.has(s.eva));
  for (const p of pins) { p.el.classList.toggle("dim", !!picked && !picked.has(p.s.eva)); p.el.classList.toggle("on", !!picked?.has(p.s.eva)); }
  berlinPin.el.classList.toggle("dim", !berlinOn); berlinPin.el.classList.toggle("on", !!picked && berlinOn);
  tip.remove(); drawRoute(); draw();
}

// ---- time player ----
const clock = () => new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", hour: "2-digit", minute: "2-digit" }).format(new Date((now() + offset) * 1000));
export function renderPlayer() {
  const el = document.getElementById("player");
  if (!map) { el.innerHTML = ""; return; }
  const icon = playing ? '<path d="M5 3h4v14H5zM11 3h4v14h-4z"/>' : '<path d="M6 3l11 7-11 7z"/>';
  const label = playing ? t("pause") : t("play");
  el.innerHTML = `<button class="play" aria-label="${esc(label)}" title="${esc(label)}"><svg width="20" height="20" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">${icon}</svg></button>
    <input type="range" min="0" max="${HORIZON}" step="60" value="${offset}" aria-label="${esc(t("play"))}"><span class="clock num"></span><p>${offset ? `<button class="text">${esc(t("toNow"))}</button>` : esc(t("playNote"))}</p>`;
  el.querySelector(".play").onclick = () => { if (!playing && offset >= HORIZON) offset = 0; playing = !playing; renderPlayer(); el.querySelector(".play").focus(); };
  el.querySelector("input").oninput = (e) => { const was = !!offset; playing = false; offset = +e.target.value; draw(); syncPlayer(); if (was !== !!offset) note(); };
  note(); syncPlayer();
}
function note() {
  const p = document.querySelector("#player p");
  if (!p) return;
  p.innerHTML = offset ? `<button class="text">${esc(t("toNow"))}</button>` : esc(t("playNote"));
  const b = p.querySelector("button");
  if (b) b.onclick = () => { offset = 0; playing = false; renderPlayer(); draw(); };
}
function syncPlayer() {
  const el = document.getElementById("player");
  const c = el.querySelector(".clock");
  if (!c) return;
  c.textContent = clock();
  if (playing) el.querySelector("input").value = offset;
}

import { STATIONS, berlinNow, byEva, destOf, grade, hhmm, hourRate, live, loadLive, loadStations, loadTrain, loadTrainIndex, norm, now, rateGrade, upcoming } from "./data.js";
import { esc, lang, setLang, store, t } from "./i18n.js";
import { tidy, whereIs } from "./track.js";
import { initMap, refreshMap, renderPlayer, showAll, showStation, showStations, showTrain } from "./map.js";

const panel = document.getElementById("panel");
const $ = (sel, el = panel) => el.querySelector(sel);
const WALK = 5; // minutes to change platforms, used by the connection check
let refresh = () => {}, failedLoad = false, visit = 0, inApp = false;

// ---------- pieces ----------
const go = (hash) => { location.hash = hash; };
function toast(msg) { const el = document.getElementById("toast"); el.textContent = msg; clearTimeout(toast.t); toast.t = setTimeout(() => (el.textContent = ""), 2600); }

function sign(title, sub, save) {
  const isSaved = save && saved().some((x) => x.h === save.h);
  return `<header class="sign"><div class="bar"><button data-back>← ${esc(t("back"))}</button><span class="grow"></span>
    ${save ? `<button data-save aria-pressed="${isSaved}">${isSaved ? "★ " + esc(t("saved")) : "☆ " + esc(t("save"))}</button>` : ""}<button data-share>${esc(t("share"))}</button></div>
    <h1 tabindex="-1">${esc(title)}</h1>${sub ? `<p class="sub" id="sub">${sub}</p>` : ""}</header><div id="stale"></div>`;
}
const saved = () => store.get("saved", []);
function bindSign(save) {
  $("[data-back]").onclick = () => (inApp ? history.back() : go("#/"));
  $("[data-share]").onclick = async () => {
    try { if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ url: location.href }); else { await navigator.clipboard.writeText(location.href); toast(t("copied")); } } catch { /* cancelled */ }
  };
  const b = $("[data-save]");
  if (b) b.onclick = () => {
    const list = saved(), on = list.some((x) => x.h === save.h);
    store.set("saved", on ? list.filter((x) => x.h !== save.h) : [save, ...list].slice(0, 12));
    b.setAttribute("aria-pressed", String(!on)); b.textContent = on ? "☆ " + t("save") : "★ " + t("saved");
  };
}
const ageMin = () => (live ? Math.max(0, Math.floor((now() - live.loaded) / 60)) : 0);
function stale() {
  const el = document.getElementById("stale");
  if (el) el.innerHTML = live && ageMin() > 30 ? `<p class="stale" role="status">${esc(t("stale", { m: ageMin() }))}</p>` : "";
}

function state(d) {
  const { st, late } = d, gone = st.ad < now();
  if (st.canc) return ["bad", t("cancelled")];
  if (!st.rt) return ["none", t("planned")];
  if (late >= 1) return [grade(late), t("minLate", { m: late })];
  return ["ok", gone ? t("left") : t("ontime")];
}
function depRow(d, { from = false } = {}) {
  const { trip, st, dest, late } = d, [cls, text] = state(d), moved = st.rt && late >= 1 && !st.canc;
  const via = st.onward.slice(0, -1).filter((x) => /Hbf|Hauptbahnhof|Flughafen/.test(x)).slice(0, 2).join(", ");
  const plat = st.newPlat ? `<strong class="late">${esc(t("platNew", { p: st.newPlat }))}</strong>` : st.plat ? esc(t("plat", { p: st.plat })) : "";
  const risk = !st.canc && st.ad > now() && st.risk !== null && late < 6 && st.risk >= 25
    ? `<span class="risk"><span class="meter"><i style="width:${st.risk}%"></i></span>${esc(t("risk", { p: st.risk }))}</span>` : "";
  return `<a class="row dep ${st.canc ? "cancel" : ""} ${st.ad < now() ? "gone" : ""}" href="#/train/${encodeURIComponent(trip.key)}">
    <span class="time num">${moved ? `<s>${hhmm(st.pd)}</s>` : ""}${hhmm(moved ? st.ad : st.pd)}</span>
    <span><span class="dest"><span class="tag">${esc(trip.label)}</span>${esc(dest)}</span>${from ? `<span class="via"><br>${esc(byEva.get(st.eva).name)}</span>` : via ? `<span class="via"><br>${esc(t("via", { v: via }))}</span>` : ""}</span>
    <span class="state ${cls}">${esc(text)}<small>${plat}</small></span>${risk}</a>`;
}
const skeleton = '<div class="skel"></div>'.repeat(6);
const problem = (msg) => `<div class="pad" style="padding-top:20px"><p>${esc(msg)}</p><button class="text" data-retry>${esc(t("retry"))}</button></div>`;

// ---------- search: stations, destinations, trains ----------
const OTHER_NAMES = { munich: "munchen", cologne: "koln", nuremberg: "nurnberg", hanover: "hannover" };
function find(raw, trainIndex) {
  let q = norm(raw);
  for (const [en, de] of Object.entries(OTHER_NAMES)) if (q.length > 3 && en.startsWith(q)) q = de;
  if (!q) return [];
  const starts = (name) => { const n = norm(name); return n.startsWith(q) ? 0 : ` ${n}`.includes(` ${q}`) ? 1 : 9; };
  const out = [];
  for (const s of STATIONS) { const r = Math.min(starts(s.name), starts(s.city)); if (r < 9) out.push([r, `#/station/${s.eva}`, s.name, t("station")]); }
  const places = new Map();
  if (live) for (const d of upcoming()) for (const name of d.st.onward) places.set(name, (places.get(name) || 0) + 1);
  const hits = [...places].map(([name, n]) => [2 + starts(name), name, n]).filter((x) => x[0] < 9).sort((a, b) => a[0] - b[0] || /Hbf/.test(b[1]) - /Hbf/.test(a[1]) || b[2] - a[2]).slice(0, 6);
  for (const [r, name] of hits) out.push([r, `#/to/${encodeURIComponent(name)}`, name, t("dest")]);
  const squash = q.replace(/ /g, "");
  if (/\d/.test(squash)) {
    const seen = new Set(), hit = [];
    const add = (key, label, note) => { const l = norm(label).replace(/ /g, ""), k = norm(key).replace(/ /g, ""); if (!seen.has(key) && (l.startsWith(squash) || k.startsWith(squash) || k.replace(/^[a-z]+/, "").startsWith(squash))) { seen.add(key); hit.push([l === squash || k === squash ? 0 : 3, key, label, note]); } };
    if (live) for (const d of upcoming()) add(d.trip.key, d.trip.label, `${t("to", { d: d.dest })}, ${hhmm(d.st.ad)}`);
    for (const [key, label] of trainIndex || []) add(key, label);
    for (const [r, key, label, note] of hit.sort((a, b) => a[0] - b[0] || a[1].length - b[1].length).slice(0, 6)) out.push([r, `#/train/${encodeURIComponent(key)}`, note ? `${label} ${note}` : label.replace(/ /g, "") === key.replace("-", "") ? label : `${label} (${key.split("-").pop()})`, t("train")]);
  }
  return out.sort((a, b) => a[0] - b[0]).slice(0, 9);
}
function bindSearch() {
  const input = $("#q"), box = $("#results");
  let index = null, sel = 0, items = [];
  const show = () => {
    items = find(input.value, index); sel = 0;
    box.innerHTML = !input.value.trim() ? "" : items.length ? items.map(([, href, name, kind], i) => `<a role="option" id="r${i}" href="${href}" aria-selected="${i === 0}">${esc(name)}<span class="kind">${esc(kind)}</span></a>`).join("") : `<p>${esc(t("nores", { q: input.value.trim() }))}</p>`;
    input.setAttribute("aria-expanded", String(!!items.length));
    items.length ? input.setAttribute("aria-activedescendant", "r0") : input.removeAttribute("aria-activedescendant");
  };
  input.onfocus = () => { loadTrainIndex().then((x) => { index = x; if (input.value) show(); }).catch(() => {}); };
  input.oninput = show;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && items[sel]) { e.preventDefault(); go(items[sel][1]); }
    else if (e.key === "Escape") { input.value = ""; show(); }
    else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
      e.preventDefault(); sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      box.querySelectorAll("a").forEach((a, i) => a.setAttribute("aria-selected", String(i === sel)));
      input.setAttribute("aria-activedescendant", `r${sel}`); box.children[sel].scrollIntoView({ block: "nearest" });
    }
  };
}
function nearMe() {
  if (!navigator.geolocation) return toast(t("geoNo"));
  navigator.geolocation.getCurrentPosition(({ coords: c }) => {
    const km = (s) => { const x = (s.lon - c.longitude) * Math.cos((c.latitude * Math.PI) / 180), y = s.lat - c.latitude; return Math.hypot(x, y) * 111.2; };
    const s = STATIONS.reduce((a, b) => (km(b) < km(a) ? b : a));
    toast(t("close", { s: s.name, k: Math.round(km(s)) })); go(`#/station/${s.eva}`);
  }, () => toast(t("geoNo")), { timeout: 8000, maximumAge: 600000 });
}

// ---------- what can I do here? Real examples for new visitors ----------
let riding = null, known = null, looking = null;
const moving = (x) => x.run && whereIs(x.run, now())?.from;
function examples(redraw) {
  if (!live) return;
  if (!riding || !live.trips.some((x) => x.key === riding.key && moving(x))) riding = live.trips.find((x) => moving(x) && !x.cut) || null;
  looking ??= (async () => { // a train with enough arrivals for the connection check
    for (const x of live.trips.filter(moving).slice(0, 8)) {
      const h = await loadTrain(x.key), at = h && mostSeen(h);
      if (at && h.s[at].h.filter((r) => r[1] !== "x" && r[1] !== null).length >= 5) { known = { key: x.key, label: x.label }; return redraw(); }
    }
  })().catch(() => { looking = null; });
}
function useCases(closable) {
  const row = (attrs, tag, a, b) => `<${tag} class="row use" ${attrs}><span><span class="dest">${esc(t(a))}</span><br><span class="small muted">${esc(b)}</span></span><span aria-hidden="true">→</span></${tag}>`;
  const link = (x, part) => `href="#/train/${encodeURIComponent(x.key)}${part}"`;
  return `<section class="block"><h2 class="usehead">${esc(t("useH"))}${closable ? `<button class="text" data-hide>${esc(t("hide"))}</button>` : ""}</h2>
    ${row("data-find", "button", "u1", t("u1x"))}
    ${known ? row(link(known, "/change"), "a", "u2", t("u2x", { t: known.label })) : ""}
    ${riding ? row(link(riding, ""), "a", "u3", t("u3x", { t: riding.label })) : ""}
    ${row('href="#/station/8000105/times"', "a", "u4", t("u4x"))}
    ${known ? row(link(known, "/history"), "a", "u5", t("u5x", { t: known.label })) : ""}</section>`;
}
panel.addEventListener("click", (e) => {
  if (e.target.closest("[data-hide]")) { store.set("noTips", true); refresh(); $("h1").focus(); }
  if (e.target.closest("[data-find]")) { if ($("#q")) $("#q").focus(); else { go("#/"); addEventListener("hashchange", () => $("#q")?.focus(), { once: true }); } }
});

// ---------- opening page ----------
function home() {
  panel.innerHTML = `<header class="sign"><div class="bar"><span class="brand">Zugpuls</span><span class="grow"></span><a href="#/about">${esc(t("about"))}</a><button data-lang lang="${lang === "de" ? "en" : "de"}">${esc(t("other"))}</button></div>
    <h1 tabindex="-1">${esc(t("title"))}</h1>
    <div class="search"><input id="q" type="search" placeholder="${esc(t("ph"))}" aria-label="${esc(t("ph"))}" autocomplete="off" spellcheck="false" enterkeyhint="go" role="combobox" aria-expanded="false" aria-controls="results"><button data-near>${esc(t("near"))}</button><div class="results" id="results" role="listbox" aria-label="${esc(t("results"))}"></div></div></header>
    <div id="stale"></div><div id="body">${skeleton}</div>`;
  $("[data-near]").onclick = nearMe;
  $("[data-lang]").onclick = () => { setLang(lang === "de" ? "en" : "de"); renderPlayer(); route(); };
  bindSearch();
  let usual = null;
  loadStations().then((x) => { usual = x; if (refresh === draw) draw(); }).catch(() => {});
  function draw() {
    const body = $("#body");
    if (!live) { if (failedLoad) body.innerHTML = problem(t("loadErr")); return; }
    const tips = !store.get("noTips", false) && !saved().length;
    if (tips) examples(() => refresh === draw && draw());
    const all = hourRate(STATIONS.map((s) => s.eva)), { wd, h } = berlinNow();
    let compare = "";
    if (usual && all.p !== null) {
      let n = 0, ok = 0;
      for (const s of Object.values(usual.st)) for (const [d, hr, a, b, c] of s.h) if (d === wd && hr === h) { n += a - c; ok += b; }
      if (n > 100) { const u = Math.round((100 * ok) / n), vars = { n: u, when: t("when", { day: t("days")[wd - 1], h }) }; compare = t(all.p >= u + 4 ? "better" : all.p <= u - 4 ? "worse" : "same", vars); }
    }
    const mine = saved().map((x) => {
      const m = x.h.match(/^#\/station\/(\d+)/), k = x.h.match(/^#\/train\/(.+)$/);
      let right = "";
      if (m) { const r = hourRate([+m[1]]); right = r.p === null ? "" : `<span class="pct ${rateGrade(r.p)}">${r.p}%</span>`; }
      if (k) { const d = upcoming().find((y) => y.trip.key === decodeURIComponent(k[1])); if (d) { const [c, s] = state(d); right = `<span class="state ${c}">${esc(s)}<small class="num">${hhmm(d.st.ad)}</small></span>`; } }
      return `<a class="row" style="grid-template-columns:1fr auto" href="${esc(x.h)}"><span class="dest">${esc(x.n)}</span>${right}</a>`;
    }).join("");
    // one row per train: where it leaves next, worst first
    const seen = new Set();
    const worst = upcoming().filter((d) => d.st.rt && !d.st.canc && d.late >= 15 && !seen.has(d.trip.id) && seen.add(d.trip.id)).sort((a, b) => b.late - a.late).slice(0, 4);
    const list = STATIONS.map((s) => ({ s, r: hourRate([s.eva]) })).sort((a, b) => (a.r.p ?? 101) - (b.r.p ?? 101));
    body.innerHTML = `<div class="now pad"><p>${esc(all.p === null ? t("noDep") : t("nowOk", { p: all.p }))} ${esc(compare)}</p><p class="small muted">${esc(t("updated", { ago: ageMin() < 1 ? t("ago0") : t("ago", { m: ageMin() }) }))}</p></div>
      ${mine ? `<section class="block"><h2>${esc(t("mine"))}</h2>${mine}</section>` : ""}
      ${tips ? useCases(true) : ""}
      ${worst.length ? `<section class="block"><h2>${esc(t("biggest"))}</h2>${worst.map((d) => depRow(d, { from: true })).join("")}</section>` : ""}
      <section class="block"><h2>${esc(t("stations"))}</h2>${list.map(({ s, r }) => `<a class="row station" href="#/station/${s.eva}"><span><span class="dest">${esc(s.name)}</span><br><span class="small muted">${esc(r.p === null ? t("noDep") : t("avg", { m: r.avg.toFixed(0) }))}</span></span><i class="dot dot-${rateGrade(r.p)}"></i><span class="pct num ${rateGrade(r.p)}">${r.p === null ? "–" : r.p + "%"}</span></a>`).join("")}</section>`;
  }
  refresh = draw; draw(); showAll();
}

// ---------- station ----------
function station(eva, tab) {
  const s = byEva.get(eva);
  if (!s) return go("#/");
  const save = { h: `#/station/${eva}`, n: s.name }, base = `#/station/${eva}`;
  panel.innerHTML = `${sign(s.name, "&nbsp;", save)}<nav class="tabs"><a href="${base}" ${tab ? "" : 'aria-current="page"'}>${esc(t("deps"))}</a><a href="${base}/times" ${tab ? 'aria-current="page"' : ""}>${esc(t("times"))}</a></nav><div id="body"></div>`;
  bindSign(save);
  const sub = () => { const r = hourRate([eva]); $("#sub").textContent = r.p === null ? t("noDep") : `${r.p}% ${t("onTimeHour")}, ${t("avg", { m: r.avg.toFixed(0) })}`; };
  const body = $("#body");
  if (tab) {
    refresh = () => live && sub(); refresh();
    bestTimes(eva, body);
  } else {
    body.innerHTML = `<div class="pad" style="padding-block:14px"><input class="filter" type="search" placeholder="${esc(t("going"))}" aria-label="${esc(t("going"))}" autocomplete="off"></div><div id="list">${skeleton}</div>`;
    const input = $(".filter"), draw = () => {
      if (!live) { if (failedLoad) $("#list").innerHTML = problem(t("loadErr")); return; }
      sub();
      const q = norm(input.value), all = upcoming().filter((d) => d.st.eva === eva);
      const rows = q ? all.filter((d) => d.st.onward.some((x) => ` ${norm(x)}`.includes(` ${q}`)) || norm(d.trip.label).replace(/ /g, "").startsWith(q.replace(/ /g, ""))) : all;
      $("#list").innerHTML = rows.length ? rows.map((d) => depRow(d)).join("") : `<p class="pad">${esc(q ? t("nodest", { q: input.value.trim() }) : t("nodeps"))}</p>`;
    };
    input.oninput = draw; refresh = draw; draw();
  }
  showStation(eva);
}

async function bestTimes(eva, body) {
  const v = visit;
  body.innerHTML = skeleton;
  let data;
  try { data = await loadStations(); } catch { if (v === visit) { body.innerHTML = problem(t("loadErr")); } return; }
  if (v !== visit) return;
  let day = berlinNow().wd, open = null;
  const draw = () => {
    const hrs = data.st[eva].h.filter((r) => r[0] === day && r[2] - r[4] >= 15).map(([, h, n, ok, x, avg]) => ({ h, n, p: Math.round((100 * ok) / (n - x)), avg }));
    // judge two-hour windows in the daytime: single hours jump around too much to plan by
    const by = new Map(hrs.map((x) => [x.h, x])), win = [];
    for (let h = 6; h <= 20; h++) { const a = by.get(h), b = by.get(h + 1); if (a && b) win.push({ h, p: (a.p * a.n + b.p * b.n) / (a.n + b.n) }); }
    const best = win.reduce((a, b) => (b.p > (a?.p ?? -1) ? b : a), null), worst = win.reduce((a, b) => (b.p < (a?.p ?? 101) ? b : a), null);
    const span = (w) => (lang === "de" ? `${w.h} bis ${w.h + 2} Uhr` : `${w.h}:00 to ${w.h + 2}:00`);
    const inside = (w, h) => w && (h === w.h || h === w.h + 1);
    const from = hrs.length ? Math.min(...hrs.map((x) => x.h)) : 0, to = hrs.length ? Math.max(...hrs.map((x) => x.h)) : -1;
    const o = by.get(open);
    body.innerHTML = `<div class="pad" style="padding-top:16px"><div class="chips" role="group">${t("d2").map((d, i) => `<button data-day="${i + 1}" aria-pressed="${day === i + 1}">${esc(d)}</button>`).join("")}</div>
      <p class="lead" style="margin-top:18px">${best && worst && best.h !== worst.h ? esc(t("bestLead", { day: t("days")[day - 1], b: span(best), w: span(worst), s: byEva.get(eva).name })) : esc(t("bestNone"))}</p>
      <div class="hours">${Array.from({ length: to - from + 1 }, (_, i) => from + i).map((h) => { const x = by.get(h); return `<button data-h="${h}" aria-pressed="${open === h}" class="${inside(best, h) ? "best" : inside(worst, h) ? "worst" : ""}" ${x ? "" : "disabled"} aria-label="${x ? esc(hourText(x)) : h}"><i style="height:${x ? x.p * 0.82 : 0}%"></i><span class="num">${(h - from) % 3 ? "" : h}</span></button>`; }).join("")}</div>
      <p class="readout num" aria-live="polite">${esc(o ? hourText(o) : t("tapHour"))}</p><p class="small muted">${esc(t("usual"))}</p></div>`;
    body.querySelectorAll("[data-day]").forEach((b) => (b.onclick = () => { day = +b.dataset.day; open = null; draw(); $(`[data-day="${day}"]`, body).focus(); }));
    body.querySelectorAll("[data-h]").forEach((b) => (b.onclick = () => { open = +b.dataset.h; draw(); $(`[data-h="${open}"]`, body).focus(); }));
  };
  const hourText = (x) => t("hourRead", { h: x.h, h2: x.h + 1, p: x.p, a: x.avg.toFixed(0), n: x.n });
  draw();
}

// ---------- trains to a destination ----------
function to(name) {
  const save = { h: `#/to/${encodeURIComponent(name)}`, n: t("toTitle", { d: name }) };
  panel.innerHTML = `${sign(t("toTitle", { d: name }), esc(t("toSub")), save)}<div id="body">${skeleton}</div>`;
  bindSign(save);
  let from = null, shown = "";
  const draw = () => {
    if (!live) { if (failedLoad) $("#body").innerHTML = problem(t("loadErr")); return; }
    const all = upcoming().filter((d) => d.st.onward.includes(name)), evas = [...new Set(all.map((d) => d.st.eva))];
    if (from && !evas.includes(from)) from = null;
    const chips = evas.length > 1 ? `<div class="chips pad" style="padding-block:14px">${[null, ...evas].map((e) => `<button data-from="${e ?? ""}" aria-pressed="${from === e}">${esc(e ? byEva.get(e).name : t("all"))}</button>`).join("")}</div>` : "";
    $("#body").innerHTML = all.length ? chips + all.filter((d) => !from || d.st.eva === from).map((d) => depRow(d, { from: true })).join("") : `<p class="pad" style="padding-top:20px">${esc(t("noTo"))}</p>`;
    panel.querySelectorAll("[data-from]").forEach((b) => (b.onclick = () => { from = +b.dataset.from || null; draw(); $(`[data-from="${from ?? ""}"]`)?.focus(); }));
    const on = from ? [from] : evas;
    if (shown !== on.join()) { shown = on.join(); showStations(on); }
  };
  refresh = draw; draw();
}

// ---------- train ----------
const pickTrip = (key) => { // the run that matters now: the first one that hasn't finished
  const runs = live.trips.filter((x) => x.key === key), end = (x) => Math.max(x.next?.[1] ?? 0, x.run?.calls.at(-1).aa ?? 0, ...x.stops.map((s) => Math.max(s.ad || 0, s.aa || 0)));
  return runs.filter((x) => end(x) > now()).sort((a, b) => end(a) - end(b))[0] || null;
};
function whereText({ start, at, from, to, end }) {
  const mins = (s) => Math.max(1, Math.round((s - now()) / 60)), late = (c) => Math.round((c.aa - c.pa) / 60);
  const head = start ? t("wStart", { s: tidy(start.name), m: mins(start.ad) }) : at ? t("wAt", { s: tidy(at.name) }) : from ? t("wNext", { s: tidy(to.name), m: mins(to.aa) }) : t("wEnd", { s: tidy(end.name), h: hhmm(end.aa) });
  const sub = start ? "" : at ? t("wLeaves", { h: hhmm(at.ad) }) : from ? t("wLeft", { s: tidy(from.name), m: Math.max(0, Math.round((now() - from.ad) / 60)) }) : "";
  const c = at || to || end, m = late(c), age = Math.max(0, Math.round(now() - live.tracked));
  return `<div class="where" aria-live="polite"><p class="lead">${esc(head)}${start || !c.rt ? "" : ` <span class="${grade(m)}">${esc(m >= 1 ? t("minLate", { m }) : t("ontime"))}</span>`}</p>${sub ? `<p>${esc(sub)}</p>` : ""}<p class="small muted"><i class="pulse"></i>${esc(t("wLive", { ago: age < 90 ? t("agoS", { s: age }) : t("ago", { m: Math.round(age / 60) }) }))}</p></div>`;
}
const mostSeen = (hist) => Object.keys(hist.s).filter((e) => hist.s[e].h.length >= 3).reduce((a, b) => (a && hist.s[a].h.length >= hist.s[b].h.length ? a : b), null);
const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

function train(key, part) {
  const v = visit;
  let hist, at = null, minutes = 15, shown, earlier = false;
  const fallback = key.replace("-", " ");
  const save = { h: `#/train/${encodeURIComponent(key)}`, n: fallback };
  panel.innerHTML = `${sign(fallback, "&nbsp;", save)}<div id="run"></div><div id="hist">${skeleton}</div>`;
  bindSign(save);

  const drawRun = () => {
    if (!live) { if (failedLoad) $("#run").innerHTML = problem(t("loadErr")); return; }
    const trip = pickTrip(key), name = trip?.label || hist?.l;
    if (name) { $("h1").textContent = name; save.n = name === fallback ? name : `${name} (${key.split("-").pop()})`; }
    if (!trip) { $("#sub").textContent = t("noRun"); $("#run").innerHTML = ""; }
    else {
      $("#sub").textContent = trip.cut ? t("cut", { d: trip.cut.to, p: trip.cut.planned }) : t("to", { d: destOf(trip) || byEva.get(trip.stops.at(-1).eva).name });
      const spot = trip.run && whereIs(trip.run, now());
      // Every stop when we have them, otherwise only the ones at our stations. Platform and risk exist only at ours.
      const all = trip.run ? trip.run.calls.map((c) => ({ plat: null, newPlat: null, risk: null, ...trip.stops.find((s) => s.eva === c.eva), name: c.name, eva: c.eva, pa: c.pa, aa: c.aa, pd: c.last ? null : c.pd, ad: c.ad, canc: c.canc, rt: c.rt, call: c })) : trip.stops;
      const next = spot ? all.findIndex((s) => s.call === (spot.at || spot.to || spot.end)) : 0, hide = earlier ? 0 : Math.max(0, next - 2);
      $("#run").innerHTML = `${spot ? whereText(spot) : ""}${hide ? `<button class="text pad" data-earlier>${esc(t(hide === 1 ? "earlier1" : "earlier", { n: hide }))}</button>` : ""}<ol class="line">${all.slice(hide).map((s) => {
        const leaving = !!s.pd, plan = leaving ? s.pd : s.pa, act = leaving ? s.ad : s.aa, late = Math.round((act - plan) / 60);
        const [cls, text] = state({ st: { ...s, ad: act }, late }), moved = s.rt && late >= 1 && !s.canc;
        const risk = !s.canc && act > now() && s.risk !== null && late < 6 && leaving ? `<span class="risk" style="grid-column:2/-1">${s.risk >= 25 ? `<span class="meter"><i style="width:${s.risk}%"></i></span>${esc(t("risk", { p: s.risk }))}` : esc(t("riskLow"))}</span>` : "";
        const here = spot && (s.call === spot.at ? "here" : spot.from && s.call === spot.from ? "moving" : "");
        return `<li class="${act < now() && !s.canc ? "past" : ""} ${s.canc ? "cancel" : ""} ${here || ""}"${here === "moving" ? ` style="--way:${Math.min(1, Math.max(0, (now() - s.ad) / (spot.to.aa - s.ad || 1))).toFixed(2)}"` : ""}><span class="time num">${moved ? `<s>${hhmm(plan)}</s>` : ""}${hhmm(moved ? act : plan)}</span>${s.eva ? `<a class="dest" href="#/station/${s.eva}">${esc(byEva.get(s.eva).name)}</a>` : `<span class="dest">${esc(tidy(s.name))}</span>`}<span class="state ${cls}">${esc(text)}<small>${s.newPlat ? `<strong class="late">${esc(t("platNew", { p: s.newPlat }))}</strong>` : s.plat ? esc(t("plat", { p: s.plat })) : ""}</small></span>${risk}</li>`;
      }).join("")}${trip.next && !trip.run ? `<li><span class="time num muted">${hhmm(trip.next[1])}</span><a class="dest" href="#/station/${trip.next[0]}">${esc(byEva.get(trip.next[0]).name)}</a><span class="state"><small>${esc(t("expected"))}</small></span></li>` : ""}</ol>`;
      const more = $("[data-earlier]");
      if (more) more.onclick = () => { earlier = true; drawRun(); $("#run .line")?.focus(); };
    }
    const sig = trip ? `t${trip.stops[0].pd}${!!trip.run}` : `h${!!hist}`;
    if (shown !== sig) { shown = sig; showTrain(trip, hist ? Object.keys(hist.s).map(Number) : []); }
  };

  const drawHist = () => {
    const box = $("#hist");
    if (!hist) { box.innerHTML = `<p class="pad muted" style="padding-top:20px">${esc(t("noHist"))}</p>`; return; }
    const evas = Object.keys(hist.s).filter((e) => hist.s[e].h.length >= 3);
    if (!evas.length) { box.innerHTML = `<p class="pad muted" style="padding-top:20px">${esc(t("noHist"))}</p>`; return; }
    at ??= mostSeen(hist);
    const s = hist.s[at], arriving = s.h.some((r) => r[1] !== "x" && r[1] !== null), col = arriving ? 1 : 2;
    const ran = s.h.filter((r) => r[1] !== "x" && r[col] !== null), x = s.h.filter((r) => r[1] === "x").length;
    const sorted = ran.map((r) => r[col]).sort((a, b) => a - b), ok = sorted.filter((m) => m < 6).length;
    const perDay = new Map(s.h.map((r) => [r[0], r[1] === "x" ? "x" : r[col]]));
    const start = new Date(`${hist.start}T12:00:00Z`), fmt = new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    const cell = (i) => {
      const m = perDay.get(i), d = fmt.format(new Date(+start + i * 864e5));
      const [c, txt] = m === undefined || m === null ? ["", t("kNone")] : m === "x" ? ["d-x", t("kX")] : [`d-${grade(m)}`, m >= 1 ? t("minLate", { m }) : t("kOk")];
      return `<i class="${c}" title="${esc(`${d}: ${txt}`)}"></i>`;
    };
    const place = byEva.get(+at).name;
    box.innerHTML = `<section class="block"><h2>${esc(t("history"))}${evas.length > 1 ? "" : " " + esc(t("at", { s: place }))}</h2><div class="pad">
      ${evas.length > 1 ? `<div class="chips" role="group" style="margin-bottom:14px">${evas.map((e) => `<button data-at="${e}" aria-pressed="${e === at}">${esc(byEva.get(+e).name)}</button>`).join("")}</div>` : ""}
      ${sorted.length ? `<p class="lead">${esc(t(arriving ? "histArr" : "histDep", { k: ok, n: sorted.length, m: Math.max(0, quantile(sorted, 0.5)), w: Math.max(0, quantile(sorted, 0.9)) }))} ${x ? esc(t("histX", { x: x === 1 ? t("day1") : t("dayN", { n: x }) })) : ""}</p>` : ""}
      <div class="days" role="img" aria-label="${esc(t("history"))}">${Array.from({ length: 30 }, (_, i) => cell(i)).join("")}</div>
      <p class="key"><span><i class="dot-ok"></i>${esc(t("kOk"))}</span><span><i class="dot-late"></i>${esc(t("kLate"))}</span><span><i class="dot-bad"></i>${esc(t("kBad"))}</span><span><i style="background:repeating-linear-gradient(45deg,var(--bad-dot) 0 2px,transparent 2px 4px)"></i>${esc(t("kX"))}</span><span><i style="background:var(--line)"></i>${esc(t("kNone"))}</span></p></div></section>
      ${arriving && sorted.length >= 5 ? `<section class="change"><h2 class="lead">${esc(t("change", { s: place }))}</h2><label for="mins" id="mlabel"></label><input id="mins" type="range" min="5" max="60" value="${minutes}"><output for="mins"></output><p class="small muted">${esc(t("changeNote", { n: sorted.length + x, w: WALK }))}</p></section>` : ""}`;
    box.querySelectorAll("[data-at]").forEach((b) => (b.onclick = () => { at = b.dataset.at; drawHist(); $(`[data-at="${at}"]`, box).focus(); }));
    const range = $("#mins", box);
    if (range) {
      const calc = () => { minutes = +range.value; $("#mlabel", box).textContent = t("changeQ", { m: minutes }); $("output", box).textContent = t("changeA", { p: Math.round((100 * sorted.filter((m) => m <= minutes - WALK).length) / (sorted.length + x)) }); };
      range.oninput = calc; calc();
    }
  };
  refresh = drawRun; drawRun();
  loadTrain(key).then((h) => { if (v !== visit) return; hist = h; drawHist(); drawRun(); if (part) (part === "change" && $(".change") || $("#hist")).scrollIntoView(); }).catch(() => { if (v === visit) $("#hist").innerHTML = problem(t("loadErr")); });
}

// ---------- how it works ----------
function about() {
  const v = visit;
  panel.innerHTML = `${sign(t("about"))}<div id="use"></div><div class="pad prose"><h2>${esc(t("a1h"))}</h2><p>${esc(t("a1"))}</p><h2>${esc(t("a2h"))}</h2><p>${esc(t("a2"))}</p><div id="cal" style="margin-top:12px"></div>
    <h2>${esc(t("a3h"))}</h2><p>${esc(t("a3"))}</p><h2>${esc(t("a4h"))}</h2><p>${esc(t("a4"))}</p></div>`;
  bindSign();
  const draw = () => { examples(() => v === visit && draw()); $("#use").innerHTML = useCases(false); };
  refresh = draw; draw();
  loadStations().then((d) => { if (v === visit) $("#cal").innerHTML = `<table><thead><tr><th>${esc(t("aSaid"))}</th><th>${esc(t("aHap"))}</th><th>${esc(t("aN"))}</th></tr></thead><tbody>${d.cal.map(([a, b, n]) => `<tr><td>${a}%</td><td>${b}%</td><td>${n.toLocaleString(lang === "de" ? "de-DE" : "en-GB")}</td></tr>`).join("")}</tbody></table>`; }).catch(() => {});
  showAll();
}

// ---------- routing and refresh ----------
function route() {
  visit++;
  const [, page = "", id = "", tab] = location.hash.split("/");
  let arg = id;
  try { arg = decodeURIComponent(id); } catch { /* broken link: use as is */ }
  if (page === "station") station(+arg, tab === "times");
  else if (page === "to" && arg) to(arg);
  else if (page === "train" && arg) train(arg, tab);
  else if (page === "about") about();
  else home();
  stale();
  panel.scrollTop = 0;
}
async function update() {
  try { const fresh = await loadLive(); failedLoad = false; if (fresh) refreshMap(); } catch { failedLoad = true; if (live) toast(t("loadErr")); }
  refresh(); stale();
}
panel.addEventListener("click", (e) => { if (e.target.closest("[data-retry]")) { update(); route(); } });
addEventListener("hashchange", () => { inApp = true; route(); if (innerWidth <= 820) scrollTo({ top: 0 }); $("h1")?.focus({ preventScroll: true }); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) update(); });
setInterval(() => { if (!document.hidden) update(); }, 30000);

setLang(lang);
initMap(go);
renderPlayer();
route();
update();

// Alerts for a train, a connection or an arrival, and putting the site on the home screen.
// The service behind it is supabase/functions/alerts. This browser keeps a copy of its own alerts for display.
import { byEva, hhmm, live, loadTrainIndex, norm, now } from "./data.js";
import { esc, lang, store, t } from "./i18n.js";
import { berlinDay } from "./trips.js";

const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API = LOCAL ? "http://localhost:8621" : "https://cfictjtkdxezatyznkcp.supabase.co/functions/v1/alerts";
export const alerts = () => store.get("alerts", []);
const keep = (list) => store.set("alerts", list);
class Problem extends Error {}

const iphone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const able = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

async function call(body) {
  let r;
  try { r = await fetch(API, body ? { method: "POST", body: JSON.stringify(body) } : {}); } catch { throw new Problem("alNet"); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Problem({ full: "alFull", push: "alPush", gone: "alPush" }[data.error] || "alNet"), { gone: data.error === "gone" });
  return data;
}
let pending = null; // one at a time: two overlapping requests could end up with two push addresses
const subscription = () => (pending ??= subscribe().finally(() => { pending = null; }));
async function subscribe() {
  // Asked first: browsers only show the question right after a tap.
  if ((await Notification.requestPermission()) !== "granted") throw new Problem("alDenied");
  const { key } = await call();
  try {
    await navigator.serviceWorker.register("sw.js");
    const reg = await navigator.serviceWorker.ready;
    const have = await reg.pushManager.getSubscription();
    if (have) return have;
    // New browsers can take a minute to register with their push service, but nobody should wait forever.
    return await Promise.race([reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }), new Promise((_, no) => setTimeout(no, 90000))]);
  } catch { throw new Problem("alPush"); }
}
async function add(alert, label, shownAs) {
  let sub = await subscription();
  const send = async () => (await call({ do: "add", sub: sub.toJSON(), alert, label })).alert;
  const made = await send().catch(async (e) => {
    if (!e.gone) throw e;
    await sub.unsubscribe(); // the push service no longer knows this address: get a new one, once
    sub = await subscription();
    return send();
  });
  keep([...alerts().filter((x) => x.id !== made.id), { ...made, ...shownAs, push: sub.endpoint }]);
}
export async function removeAlert(id) {
  const endpoint = alerts().find((x) => x.id === id)?.push; // the address it was made with
  if (endpoint) await call({ do: "remove", endpoint, id });
  keep(alerts().filter((x) => x.id !== id));
}
/** On every visit: drop alerts that are over, and move them if the browser changed its push address. */
export async function startAlerts(openPage) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (e) => { if (typeof e.data?.open === "string") openPage(e.data.open || "#/"); });
  try {
    if (location.protocol === "https:" || LOCAL) await navigator.serviceWorker.register("sw.js");
    if (!alerts().length || !able() || Notification.permission !== "granted") return;
    const today = berlinDay(now()).date;
    keep(alerts().filter((x) => !x.date || x.date >= today));
    let sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
    if (sub && alerts().length) {
      const there = new Set((await call({ do: "list", endpoint: sub.endpoint })).alerts.map((x) => x.id));
      // The service gave up on this address: start over with a new one, so no alert is lost silently.
      if (alerts().some((x) => x.push === sub.endpoint && !there.has(x.id))) { await sub.unsubscribe(); sub = null; }
    }
    if (!alerts().length) return;
    sub ??= await subscription();
    for (const x of alerts().filter((y) => y.push !== sub.endpoint)) {
      const { alert } = await call({ do: "add", quiet: true, sub: sub.toJSON(), alert: { ...x, lang } });
      if (x.push) await call({ do: "remove", endpoint: x.push, id: x.id });
      keep(alerts().map((y) => (y.id === x.id ? { ...y, id: alert.id, push: sub.endpoint } : y)));
    }
  } catch { /* offline: try again next time */ }
}

// ---------- pieces of page ----------
const day = (date) => new Intl.DateTimeFormat(lang === "de" ? "de-DE" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));
const often = (x) => (x.date ? day(x.date) : t(x.days.length === 7 ? "alDaily" : "alWeek"));
const about = (x) => ({ train: t("alIsLate", { s: byEva.get(x.eva).name }), change: t("alIsChange", { n: x.nextLabel || x.next, s: byEva.get(x.eva).name }), arrive: t("alIsArrive", { s: byEva.get(x.eva).name, m: x.lead }) })[x.kind];
export const alertRows = (list, named) => list.map((x) => `<div class="row alertrow">${named ? `<a class="dest" href="#/train/${encodeURIComponent(x.key)}">${esc(x.label)}</a>` : ""}<span class="${named ? "small muted" : "dest"}">${esc(about(x))}<span class="small muted"> · ${esc(often(x))}</span></span><button class="text" data-unalert="${esc(x.id)}" aria-label="${esc(t("alOffA", { a: `${x.label}, ${about(x)}` }))}">${esc(t("alOff"))}</button></div>`).join("");

let install = null, redraw = () => {};
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); install = e; redraw(); });
addEventListener("appinstalled", () => { install = null; redraw(); });
export const onInstall = (f) => { redraw = f; };
/** "Put Zugpuls on your home screen": a button where the browser offers it, the steps on iPhones, otherwise nothing. */
export function installBox(always = false) {
  if (installed() || (!install && !iphone && !always)) return "";
  return `<section class="block"><h2>${esc(t("inH"))}</h2><div class="pad"><p>${esc(t(install ? "inText" : iphone ? "inIphone" : "inOther"))}</p>${install ? `<button class="main" data-install>${esc(t("inBtn"))}</button>` : ""}</div></section>`;
}
document.addEventListener("click", async (e) => {
  if (e.target.closest("[data-install]") && install) { const p = install; install = null; await p.prompt(); redraw(); }
});

/** The alert options on a train's page. trip: today's run or null. hist: its last 30 days or null. */
export function alertBox(el, { key, label, trip, hist, toast, prefer = 0 }) {
  const stops = new Map(); // station -> planned times, from today's run or else from its usual ones
  for (const [e, x] of Object.entries(hist?.s || {})) stops.set(+e, { arr: x.a, dep: x.d });
  for (const s of trip?.stops || []) stops.set(s.eva, { arr: s.pa ? hhmm(s.pa) : null, dep: s.pd ? hhmm(s.pd) : null, pa: s.pa, pd: s.pd, aa: s.aa, ad: s.ad });
  // Stations still ahead first, in travel order; those already passed are for its next run.
  const due = (x) => { const ts = x.pd ?? x.pa; return ts ? ts + ((x.ad ?? x.aa) < now() ? 1e6 : 0) : 2e10 + parseInt((x.dep || x.arr || "0").replace(":", ""), 10); };
  const at = (kind) => [...stops].filter(([, x]) => (kind === "train" ? x.dep : x.arr)).sort(([, a], [, b]) => due(a) - due(b));
  let kind = null, index = [];

  /** The next day this train is due there, as a German calendar date. */
  const nextDate = (eva) => {
    const x = stops.get(eva), ts = kind === "train" ? x.pd : x.pa, clock = kind === "train" ? x.dep : x.arr;
    if (ts && (kind === "train" ? x.ad : x.aa) > now()) return berlinDay(ts).date; // a late train is still today's
    return berlinDay(now() + (clock > hhmm(now()) && !ts ? 0 : 86400)).date;
  };
  const onward = (eva) => { // trains leaving there in the four hours after this one arrives
    const x = stops.get(eva), mins = (c) => +c.slice(0, 2) * 60 + +c.slice(3), inTime = (c) => { const m = (mins(c) - mins(x.arr) + 1440) % 1440; return m >= 3 && m <= 240; };
    const seen = new Set([key]), soon = (live?.deps || []).filter((d) => d.st.eva === eva && d.st.pd > now() && inTime(hhmm(d.st.pd)) && !seen.has(d.trip.key) && seen.add(d.trip.key))
      .sort((a, b) => a.st.pd - b.st.pd).map((d) => ({ key: d.trip.key, label: d.trip.label, note: `${hhmm(d.st.pd)} ${t("to", { d: d.dest })}`, stops: d.st.onward }));
    const rest = index.filter(([k, , , evas]) => evas.includes(eva) && !seen.has(k)).map(([k, l]) => ({ key: k, label: l, note: "", stops: [] }));
    return [...soon, ...rest].map((o) => ({ ...o, value: norm(o.label) === norm(o.key) ? o.label : `${o.label} (${o.key.split("-").pop()})` }));
  };
  const chosen = (eva, typed) => onward(eva).find((o) => norm(o.value) === norm(typed) || norm(o.key) === norm(typed));

  function draw() {
    const mine = alerts().filter((x) => x.key === key), kinds = ["train", "change", "arrive"].filter((k) => at(k).length);
    if (!kinds.length && !mine.length) { el.innerHTML = ""; return; }
    el.innerHTML = `<section class="block alerts"><h2 tabindex="-1">${esc(t("alH"))}</h2>${alertRows(mine)}
      ${kinds.map((k) => `<button class="row use" data-kind="${k}" aria-expanded="${k === kind}"><span><span class="dest">${esc(t(`al_${k}`))}</span><br><span class="small muted">${esc(t(`al_${k}X`))}</span></span><span aria-hidden="true">${k === kind ? "−" : "+"}</span></button>${k === kind ? form(k) : ""}`).join("")}</section>`;
    el.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { kind = kind === b.dataset.kind ? null : b.dataset.kind; draw(); el.querySelector(`[data-kind="${b.dataset.kind}"]`).focus(); if (kind === "change") loadTrainIndex().then((x) => { index = x; fillNext(); }).catch(() => {}); }));
    const f = el.querySelector("form");
    if (!f) return;
    f.elements.at.onchange = () => { if (f.elements.next) f.elements.next.value = ""; fillNext(); label2(); };
    if (f.elements.next) f.elements.next.oninput = fillTo;
    f.onsubmit = submit;
    fillNext(); label2();
  }
  function form(k) {
    if (!able()) return `<div class="pad alertform"><p>${esc(t(iphone ? "alIphone" : "alCant"))}</p></div>`;
    const list = at(k), station = `<label>${esc(t(k === "change" ? "alChangeAt" : "station"))}<select name="at">${list.map(([e, x]) => `<option value="${e}"${e === prefer ? " selected" : ""}>${esc(byEva.get(e).name)}, ${esc(k === "train" ? x.dep : x.arr)}</option>`).join("")}</select></label>`;
    return `<form class="pad alertform">${station}
      ${k === "arrive" ? `<label>${esc(t("alLead"))}<select name="lead">${[5, 10, 15, 30, 45, 60].map((m) => `<option value="${m}"${m === 15 ? " selected" : ""}>${esc(t("alBefore", { m }))}</option>`).join("")}</select></label>` : ""}
      ${k === "change" ? `<label>${esc(t("alNext"))}<input name="next" list="onward" autocomplete="off" required placeholder="${esc(t("alNextPh"))}"><datalist id="onward"></datalist></label><label data-to hidden>${esc(t("alTo"))}<select name="to"></select></label>` : ""}
      <label>${esc(t("alWhen"))}<select name="when"><option value="once"></option><option value="week">${esc(t("alWeek"))}</option><option value="daily">${esc(t("alDaily"))}</option></select></label>
      <p class="problem" role="alert"></p><button class="main">${esc(t("alOn"))}</button><p class="small muted">${esc(t(`al_${k}N`))} ${esc(t("alNote"))}</p></form>`;
  }
  const f = () => el.querySelector("form");
  function label2() { if (f()) f().elements.when.options[0].textContent = t("alOnce", { d: day(nextDate(+f().elements.at.value)) }); }
  function fillNext() {
    if (!f()?.elements.next) return;
    f().querySelector("datalist").innerHTML = onward(+f().elements.at.value).map((o) => `<option value="${esc(o.value)}">${esc(o.note)}</option>`).join("");
    fillTo();
  }
  function fillTo() {
    const o = chosen(+f().elements.at.value, f().elements.next.value), box = f().querySelector("[data-to]");
    box.hidden = !o?.stops.length;
    if (!box.hidden) f().elements.to.innerHTML = o.stops.map((s, i) => `<option${i === o.stops.length - 1 ? " selected" : ""}>${esc(s)}</option>`).join("");
  }
  async function submit(e) {
    e.preventDefault();
    const x = f().elements, eva = +x.at.value, button = f().querySelector(".main"), say = (k) => { el.querySelector(".problem").textContent = t(k); };
    say("");
    const next = kind === "change" ? chosen(eva, x.next.value) : null;
    if (kind === "change" && !next) { say("alNoTrain"); x.next.focus(); return; }
    const alert = {
      kind, key, eva, lang, ...(x.when.value === "once" ? { date: nextDate(eva) } : { days: x.when.value === "week" ? [1, 2, 3, 4, 5] : [1, 2, 3, 4, 5, 6, 7] }),
      ...(kind === "arrive" ? { lead: +x.lead.value } : {}), ...(next ? { next: next.key, to: next.stops.length ? x.to.value : null } : {}),
    };
    button.disabled = true; button.textContent = t("alWait");
    const slow = setTimeout(() => { button.textContent = t("alSlow"); }, 4000); // a browser's very first alert can take a while
    try { await add(alert, label, { label, nextLabel: next?.label }); kind = null; draw(); toast(t("alDone")); el.querySelector("h2").focus(); }
    catch (err) {
      const why = err instanceof Problem ? err.message : "alNet";
      clearTimeout(slow); button.disabled = false; button.textContent = t("alOn");
      if (button.isConnected) say(why); else toast(t(why)); // the form was closed meanwhile: still say so
    } finally { clearTimeout(slow); }
  }
  draw();
  return draw;
}

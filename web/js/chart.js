// The delay curve on a train's page: one point per day, in the same columns as the row of day boxes above it.
const HEIGHT = 170, TOP = 18, BASE = 142;

/** A smooth line through every point that never swings above or below its neighbours (monotone cubic). */
export function smooth(pts) {
  if (pts.length < 2) return "";
  const n = pts.length, dx = [], slope = [], m = [];
  for (let i = 0; i < n - 1; i++) { dx.push(pts[i + 1][0] - pts[i][0]); slope.push((pts[i + 1][1] - pts[i][1]) / dx[i]); }
  for (let i = 0; i < n; i++) {
    const a = slope[i - 1], b = slope[i];
    m.push(a === undefined ? b : b === undefined ? a : a * b <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / a + (dx[i] + 2 * dx[i - 1]) / b));
  }
  const f = (v) => v.toFixed(1);
  return `M${f(pts[0][0])},${f(pts[0][1])}` + pts.slice(1).map(([x, y], i) => {
    const [u, v] = pts[i], h = dx[i] / 3;
    return `C${f(u + h)},${f(v + m[i] * h)} ${f(x - h)},${f(y - m[i + 1] * h)} ${f(x)},${f(y)}`;
  }).join("");
}

/** days: one entry per day, minutes late, "x" for cancelled or null for no data. */
export function delayChart(days, width, { grade, date, unit }) {
  const X = (i) => ((i + 0.5) / days.length) * width;
  const most = Math.max(10, ...days.filter((d) => typeof d === "number"));
  const step = [5, 10, 15, 20, 30, 60, 120, 240, 480].find((s) => most / s <= 4) || 960, top = Math.ceil(most / step) * step;
  const Y = (m) => BASE - (Math.max(0, m) / top) * (BASE - TOP);
  const pts = days.map((d, i) => (typeof d === "number" ? [X(i), Y(d), i, d] : null)).filter(Boolean);

  // Solid between days in a row; dashed where days in between were cancelled or have no data.
  const line = smooth(pts), curves = line.split("C"), at = (i) => `M${pts[i][0].toFixed(1)},${pts[i][1].toFixed(1)}C${curves[i + 1]}`;
  let solid = "", dashed = "";
  for (let i = 0; i < pts.length - 1; i++) if (pts[i + 1][2] - pts[i][2] === 1) solid += at(i); else dashed += at(i);

  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const dates = [0, 1, 2, 3, 4].map((k) => Math.round((k * (days.length - 1)) / 4));
  return `<svg class="curve" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" aria-hidden="true">
    ${ticks.map((v) => `<line class="grid" x1="0" x2="${width}" y1="${Y(v)}" y2="${Y(v)}"/>`).join("")}
    ${pts.length > 1 ? `<path class="area" d="${line}L${pts.at(-1)[0]},${BASE}L${pts[0][0]},${BASE}Z"/>` : ""}
    <path class="stroke" d="${solid}"/><path class="stroke dash" d="${dashed}"/>
    <line class="cross" y1="0" y2="${BASE}"/>
    ${pts.map(([x, y, , d]) => `<circle class="p-${grade(d)}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"/>`).join("")}
    ${days.map((d, i) => (d === "x" ? `<path class="off" d="M${X(i) - 3.5},${BASE - 3.5}l7,7m0,-7l-7,7"/>` : "")).join("")}
    ${ticks.slice(1).map((v, i, all) => `<text x="0" y="${Y(v) - 4}">${v}${i === all.length - 1 ? ` ${unit}` : ""}</text>`).join("")}
    ${dates.map((i, k) => `<text x="${k === 0 ? 0 : k === 4 ? width : X(i)}" y="${HEIGHT - 8}" text-anchor="${k === 0 ? "start" : k === 4 ? "end" : "middle"}">${date(i)}</text>`).join("")}
    <circle class="ring" r="7"/></svg>`;
}

/** Moves the marker to a day. */
export function markDay(svg, days, i) {
  if (!svg) return;
  const x = ((i + 0.5) / days.length) * svg.viewBox.baseVal.width, cross = svg.querySelector(".cross"), ring = svg.querySelector(".ring");
  cross.setAttribute("x1", x); cross.setAttribute("x2", x);
  const dot = [...svg.querySelectorAll("circle:not(.ring)")][days.slice(0, i).filter((d) => typeof d === "number").length];
  const on = typeof days[i] === "number";
  ring.style.display = on ? "" : "none";
  if (on) { ring.setAttribute("cx", dot.getAttribute("cx")); ring.setAttribute("cy", dot.getAttribute("cy")); }
}

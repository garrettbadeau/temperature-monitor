// Pure chart math and geometry (no React, no DOM), used by components/LineChart.tsx.
import type { FireEvent } from "@temperature-monitor/openapi";

export type Point = { t: number; v: number };
export type FireMark = { t: number; event: FireEvent };

export const CHART_W = 720;
export const CHART_H = 240;
export const CHART_MARGIN = { top: 12, right: 16, bottom: 28, left: 44 };

export function niceTicks(min: number, max: number, minStep: number, count = 4): number[] {
  const span = max - min || 1;
  const rough = span / count;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const frac = rough / pow;
  const step = Math.max((frac <= 1 ? 1 : frac <= 2 ? 2 : frac <= 5 ? 5 : 10) * pow, minStep);
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.5; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

// Centered time-window mean: each point averages the readings within +/- windowMs/2 of
// it, so the line has no lag. Near the ends the window just has fewer readings.
// `data` must be sorted by time.
export function centeredMean(data: Point[], windowMs: number): Point[] {
  const half = windowMs / 2;
  const out: Point[] = [];
  let lo = 0;
  let hi = 0; // data[lo..hi) is the current window
  let sum = 0;
  for (let i = 0; i < data.length; i++) {
    while (hi < data.length && data[hi].t <= data[i].t + half) sum += data[hi++].v;
    while (data[lo].t < data[i].t - half) sum -= data[lo++].v;
    out.push({ t: data[i].t, v: sum / (hi - lo) });
  }
  return out;
}

// SVG path through the points as a monotone cubic curve (Fritsch-Carlson): smooth, passes
// through every point, and never overshoots between neighbours, so it can't invent peaks.
// `pts` are [x, y] in screen space, sorted by x.
export function monotonePath(pts: [number, number][]): string {
  const n = pts.length;
  const f = (v: number) => v.toFixed(1);
  if (n === 0) return "";
  if (n === 1) return `M${f(pts[0][0])},${f(pts[0][1])}`;

  const dx: number[] = [];
  const sec: number[] = []; // secant slopes
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0]);
    sec.push(dx[i] > 0 ? (pts[i + 1][1] - pts[i][1]) / dx[i] : 0);
  }
  const m: number[] = new Array(n);
  m[0] = sec[0];
  m[n - 1] = sec[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = sec[i - 1] * sec[i] <= 0 ? 0 : (sec[i - 1] + sec[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (sec[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / sec[i];
    const b = m[i + 1] / sec[i];
    const h = a * a + b * b;
    if (h > 9) {
      const t = 3 / Math.sqrt(h);
      m[i] = t * a * sec[i];
      m[i + 1] = t * b * sec[i];
    }
  }

  let d = `M${f(pts[0][0])},${f(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const k = dx[i] / 3;
    d += `C${f(x0 + k)},${f(y0 + m[i] * k)} ${f(x1 - k)},${f(y1 - m[i + 1] * k)} ${f(x1)},${f(y1)}`;
  }
  return d;
}

// One dot per sample, drawn as a single path of zero-length round-capped segments
// (cheap even for thousands of points).
export function dotsPath(points: Point[], x: (t: number) => number, y: (v: number) => number): string {
  return points.map((p) => `M${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}h0`).join("");
}

export function formatTime(t: number, spanMs: number): string {
  const d = new Date(t);
  if (spanMs > 3 * 24 * 3600 * 1000) {
    return d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  if (spanMs > 24 * 3600 * 1000) {
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });
  }
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export type ChartGeometry = {
  tMin: number;
  tMax: number;
  ticks: number[]; // y-axis tick values
  xTicks: number[]; // x-axis tick times
  x: (t: number) => number;
  y: (v: number) => number;
};

export type GeometryInput = {
  data: Point[];
  outdoor: Point[];
  fires: FireMark[];
  decimals: number;
  domain?: [number, number];
  tickStep?: number;
};

// Scales and axes for the series. The x-extent also covers outdoor readings and fire
// starts so none fall off the plot. Returns null when there is nothing to plot.
export function computeGeometry({ data, outdoor, fires, decimals, domain, tickStep }: GeometryInput): ChartGeometry | null {
  if (data.length === 0) return null;
  const { top, right, bottom, left } = CHART_MARGIN;
  const all = [...data, ...outdoor];
  const tMin = Math.min(...all.map((p) => p.t), ...fires.map((f) => f.t));
  const tMax = Math.max(...all.map((p) => p.t), ...fires.map((f) => f.t));
  let vMin = Math.min(...all.map((p) => p.v));
  let vMax = Math.max(...all.map((p) => p.v));
  if (vMin === vMax) {
    vMin -= 1;
    vMax += 1;
  }
  // With whole-number labels, never space ticks closer than 1 (avoids repeated labels).
  let ticks: number[];
  let yMin: number;
  let yMax: number;
  if (domain) {
    [yMin, yMax] = domain;
    const step = tickStep ?? (yMax - yMin) / 4;
    ticks = [];
    for (let v = yMin; v <= yMax + 1e-9; v += step) ticks.push(Number(v.toFixed(6)));
  } else {
    ticks = niceTicks(vMin, vMax, decimals === 0 ? 1 : 0);
    yMin = Math.min(vMin, ticks[0]);
    yMax = Math.max(vMax, ticks[ticks.length - 1]);
  }
  const x = (t: number) =>
    tMax === tMin ? (left + CHART_W - right) / 2 : left + ((t - tMin) / (tMax - tMin)) * (CHART_W - left - right);
  // Clamp so out-of-range values stay inside the plot area when the domain is fixed.
  const y = (v: number) =>
    top + (1 - (Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin)) * (CHART_H - top - bottom);
  const xTicks = Array.from({ length: 5 }, (_, i) => tMin + ((tMax - tMin) * i) / 4);
  return { tMin, tMax, ticks, xTicks, x, y };
}

// Index of the point whose x position is closest to `px` (chart units), or -1 if empty.
export function nearestIndex(data: Point[], x: (t: number) => number, px: number): number {
  let best = -1;
  let bestDist = Infinity;
  for (let i = 0; i < data.length; i++) {
    const d = Math.abs(x(data[i].t) - px);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

// The point closest in time to `t`, or null if there are none.
export function nearestInTime(points: Point[], t: number): Point | null {
  return points.length ? points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)) : null;
}

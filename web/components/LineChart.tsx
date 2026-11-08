"use client";

import { useMemo, useState } from "react";

export type Point = { t: number; v: number };
export type FireMark = { t: number; event: "cold-start" | "stoke" };

const FIRE_ICON: Record<FireMark["event"], { icon: string; label: string }> = {
  "cold-start": { icon: "🔥", label: "Cold start" },
  stoke: { icon: "🪵", label: "Stoke" },
};

type Props = {
  title: string; // used for the accessible label
  data: Point[];
  unit: string; // e.g. "°C" or "%"
  color: string; // CSS color / var()
  decimals?: number;
  domain?: [number, number]; // fixed y-axis range; auto-scaled if omitted
  tickStep?: number; // y-axis tick spacing when a fixed domain is given
  outdoor?: Point[]; // outdoor series drawn behind the indoor line
  fires?: FireMark[]; // fire events, drawn as icons on the x-axis
};

const W = 720;
const H = 240;
const M = { top: 12, right: 16, bottom: 28, left: 44 };

function niceTicks(min: number, max: number, minStep: number, count = 4): number[] {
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

function formatTime(t: number, spanMs: number): string {
  const d = new Date(t);
  if (spanMs > 24 * 3600 * 1000) {
    return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric" });
  }
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export default function LineChart({ title, data, unit, color, decimals = 0, domain, tickStep, outdoor = [], fires = [] }: Props) {
  const [hover, setHover] = useState<number | null>(null);

  const geo = useMemo(() => {
    if (data.length === 0) return null;
    // The x-extent also covers outdoor readings and fire starts so none fall off the plot.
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
      tMax === tMin
        ? (M.left + W - M.right) / 2
        : M.left + ((t - tMin) / (tMax - tMin)) * (W - M.left - M.right);
    // Clamp so out-of-range values stay inside the plot area when the domain is fixed.
    const y = (v: number) =>
      M.top + (1 - (Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin)) * (H - M.top - M.bottom);
    const xTicks = Array.from({ length: 5 }, (_, i) => tMin + ((tMax - tMin) * i) / 4);
    return { tMin, tMax, ticks, x, y, xTicks };
  }, [data, outdoor, decimals, domain, tickStep, fires]);

  if (!geo) return <div className="empty">No readings in this range.</div>;

  const { tMin, tMax, ticks, x, y, xTicks } = geo;
  const spanMs = tMax - tMin;
  const outPath = outdoor.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");
  const path = data.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ");

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < data.length; i++) {
      const d = Math.abs(x(data[i].t) - px);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    setHover(best);
  }

  const hp = hover !== null ? data[hover] : null;
  // Outdoor reading closest in time to the hovered indoor point (readings are 15 min apart).
  const hoverOut = hp && outdoor.length ? outdoor.reduce((a, b) => (Math.abs(b.t - hp.t) < Math.abs(a.t - hp.t) ? b : a)) : null;

  return (
    <div className="chart-wrap">
      {outdoor.length > 0 && (
        <div className="legend">
          <span style={{ "--swatch": color } as React.CSSProperties}>Indoor</span>
          <span style={{ "--swatch": "var(--outdoor)" } as React.CSSProperties}>Outdoor</span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${title} over time, ${data.length} readings`}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        {/* grid + y axis labels */}
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={W - M.right} y1={y(v)} y2={y(v)} stroke="var(--grid)" strokeWidth={1} />
            <text x={M.left - 8} y={y(v)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="var(--text-muted)">
              {v.toFixed(decimals)}
            </text>
          </g>
        ))}
        {/* x axis labels */}
        {xTicks.map((t, i) => (
          <text
            key={i}
            x={x(t)}
            y={H - 8}
            textAnchor={i === 0 ? "start" : i === xTicks.length - 1 ? "end" : "middle"}
            fontSize={11}
            fill="var(--text-muted)"
          >
            {formatTime(t, spanMs)}
          </text>
        ))}

        {/* outdoor line, behind the indoor one */}
        {outdoor.length > 0 && (
          <path d={outPath} fill="none" stroke="var(--outdoor)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {outdoor.length === 1 && <circle cx={x(outdoor[0].t)} cy={y(outdoor[0].v)} r={4} fill="var(--outdoor)" />}

        {/* data line */}
        <path d={path} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {data.length === 1 && <circle cx={x(data[0].t)} cy={y(data[0].v)} r={4} fill={color} />}

        {/* fire starts, sitting on the x-axis */}
        {fires.map(({ t, event }) => (
          <g key={`${event}-${t}`}>
            <title>{`${FIRE_ICON[event].label} ${new Date(t).toLocaleString()}`}</title>
            <line x1={x(t)} x2={x(t)} y1={M.top} y2={H - M.bottom} stroke="var(--series-3, #e25822)" strokeWidth={1} strokeDasharray="2 3" opacity={0.5} />
            <text x={x(t)} y={H - M.bottom} textAnchor="middle" dominantBaseline="central" fontSize={16}>
              {FIRE_ICON[event].icon}
            </text>
          </g>
        ))}

        {/* hover crosshair + marker */}
        {hp && (
          <g>
            <line x1={x(hp.t)} x2={x(hp.t)} y1={M.top} y2={H - M.bottom} stroke="var(--text-muted)" strokeWidth={1} strokeDasharray="3 3" />
            <circle cx={x(hp.t)} cy={y(hp.v)} r={4} fill={color} stroke="var(--surface-1)" strokeWidth={2} />
          </g>
        )}
      </svg>

      {hp && (
        <div className="tooltip" style={{ left: `${(x(hp.t) / W) * 100}%` }}>
          <strong>
            {hp.v.toFixed(decimals)} {unit}
          </strong>
          {hoverOut && (
            <span>
              Outdoor {hoverOut.v.toFixed(decimals)} {unit}
            </span>
          )}
          <span>{new Date(hp.t).toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}

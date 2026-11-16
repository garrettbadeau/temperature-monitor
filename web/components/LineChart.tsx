"use client";

import { useMemo, useState } from "react";
import {
  CHART_H,
  CHART_MARGIN,
  CHART_W,
  centeredMean,
  computeGeometry,
  dotsPath,
  formatTime,
  monotonePath,
  nearestIndex,
  nearestInTime,
  type FireMark,
  type Point,
} from "@/lib/chartMath";

export type { FireMark, Point };

const FIRE_ICON: Record<FireMark["event"], { icon: string; label: string }> = {
  "cold-start": { icon: "🔥", label: "Cold start" },
  stoke: { icon: "🪵", label: "Stoke" },
};

type Props = {
  title: string; // used for the accessible label
  data: Point[];
  seriesLabel: string; // name of the main series in the legend, e.g. "Indoor"
  outdoorLabel?: string; // name of the outdoor series (default "Outdoor")
  unit: string; // e.g. "°C" or "%"
  color: string; // CSS color / var()
  decimals?: number;
  domain?: [number, number]; // fixed y-axis range; auto-scaled if omitted
  tickStep?: number; // y-axis tick spacing when a fixed domain is given
  outdoor?: Point[]; // secondary series drawn behind the main line
  fires?: FireMark[]; // fire events, drawn as icons on the x-axis
  smoothMs?: number; // centered-mean window for the line, in ms; 0 draws the raw points as the line
  dots?: boolean; // draw a dot per sample (default true)
  legend?: string; // legend text; defaults to seriesLabel plus the smoothing description
};

const DEFAULT_SMOOTH_MS = 10 * 60 * 1000; // centered window for the smoothed line
const W = CHART_W;
const H = CHART_H;
const M = CHART_MARGIN;

export default function LineChart({ title, data, seriesLabel, outdoorLabel = "Outdoor", unit, color, decimals = 0, domain, tickStep, outdoor = [], fires = [], smoothMs = DEFAULT_SMOOTH_MS, dots = true, legend }: Props) {
  const [hover, setHover] = useState<number | null>(null);

  const smooth = useMemo(() => (smoothMs > 0 ? centeredMean(data, smoothMs) : data), [data, smoothMs]);

  const geo = useMemo(
    () => computeGeometry({ data, outdoor, fires, decimals, domain, tickStep }),
    [data, outdoor, decimals, domain, tickStep, fires],
  );

  if (!geo) return <div className="empty">No readings in this range.</div>;

  const { tMin, tMax, ticks, x, y, xTicks } = geo;
  const spanMs = tMax - tMin;
  const outPath = monotonePath(outdoor.map((p) => [x(p.t), y(p.v)]));
  const path = monotonePath(smooth.map((p) => [x(p.t), y(p.v)]));

  function onMove(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const best = nearestIndex(data, x, px);
    setHover(best >= 0 ? best : null);
  }

  const legendText = legend ?? (smoothMs > 0 ? `${seriesLabel} (dots = readings, line = ${Math.round(smoothMs / 60000)} min centered average)` : "");
  const hp = hover !== null ? data[hover] : null;
  // Secondary-series reading closest in time to the hovered point.
  const hoverAvg = hover !== null ? smooth[hover] : null;
  const hoverOut = hp ? nearestInTime(outdoor, hp.t) : null;

  return (
    <div className="chart-wrap">
      <div className="legend">
        {legendText && <span style={{ "--swatch": color } as React.CSSProperties}>{legendText}</span>}
        {outdoor.length > 0 && <span style={{ "--swatch": "var(--outdoor)" } as React.CSSProperties}>{outdoorLabel}</span>}
      </div>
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
        {outdoor.length > 0 && (
          <path d={dotsPath(outdoor, x, y)} stroke="var(--outdoor)" strokeWidth={5} strokeLinecap="round" />
        )}

        {/* individual indoor readings, then the smoothed line on top */}
        {dots && (
          <path d={dotsPath(data, x, y)} stroke={color} strokeWidth={data.length > 3000 ? 2 : 4} strokeLinecap="round" opacity={0.45} />
        )}
        <path d={path} fill="none" stroke={color} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" />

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
              {outdoorLabel} {hoverOut.v.toFixed(decimals)} {unit}
            </span>
          )}
          {hoverAvg && smoothMs > 0 && (
            <span>
              {Math.round(smoothMs / 60000)} min avg {hoverAvg.v.toFixed(decimals + 1)} {unit}
            </span>
          )}
          <span>{new Date(hp.t).toLocaleString()}</span>
        </div>
      )}
    </div>
  );
}

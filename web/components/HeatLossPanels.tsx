"use client";

import { useEffect, useMemo, useState } from "react";
import LineChart, { type Point } from "@/components/LineChart";

const REFRESH_MS = 10 * 60 * 1000; // these change slowly
const UA_RANGE_MS = 30 * 24 * 3600 * 1000;

const UA_WINDOWS = [
  { hours: 24, label: "24 hours" },
  { hours: 48, label: "48 hours" },
  { hours: 168, label: "7 days" },
] as const;

type HeatLossWindow = {
  windowEnd: string;
  ua: number | null;
  kwhPerDegreeDay: number | null;
  steady: boolean;
  loads: number;
};
type HeatLossResponse = { config: { steadyTolC: number }; windows: HeatLossWindow[] };

type WoodForecast = {
  assumptions: { cordsPurchased: number; kgPerCord: number; targetTempF: number };
  estimate: {
    ua: number | null;
    loads?: number;
    spanHours?: number;
    confidence: "low" | "ok";
    confidenceNotes: string[];
  } | null;
  used: { loads: number; cords: number };
  remaining: { cords: number };
  forecast: {
    runOut: string | null;
    runOutEarliest: string | null;
    runOutLatest: string | null;
    uaSpread: number;
    seasonCords: number;
    cordsLeftAtSeasonEnd: number;
    daily: { t: string; remainingCords: number }[];
  } | null;
  reason?: string;
};

// Fetch JSON now and every REFRESH_MS; re-runs when `url` changes.
function useApi<T>(url: string): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
        const body = await res.json();
        if (!cancelled) {
          setData(body);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      }
    }
    load();
    const id = setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [url]);
  return { data, error };
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", day: "numeric" });

export function HeatLossCard({ apiUrl }: { apiUrl: string }) {
  const [hours, setHours] = useState<number>(48);
  // Whole-hour start so the URL (and so the fetch effect) stays stable between renders.
  const [startIso] = useState(() => {
    const d = new Date(Date.now() - UA_RANGE_MS);
    d.setMinutes(0, 0, 0);
    return d.toISOString();
  });
  const { data, error } = useApi<HeatLossResponse>(
    `${apiUrl}/heat-loss?windowHours=${hours}&start=${encodeURIComponent(startIso)}&steadyOnly=1`,
  );

  const points = useMemo<Point[]>(
    () =>
      (data?.windows ?? [])
        .filter((w) => w.ua !== null)
        .map((w) => ({ t: Date.parse(w.windowEnd), v: w.ua as number })),
    [data],
  );
  const latest = data?.windows.filter((w) => w.ua !== null).at(-1) ?? null;

  return (
    <section className="card">
      <h2>Heat loss (UA, kW/°C)</h2>
      <div className="segmented" role="group" aria-label="UA window" style={{ marginBottom: 8 }}>
        {UA_WINDOWS.map((w) => (
          <button key={w.hours} aria-pressed={hours === w.hours} onClick={() => setHours(w.hours)}>
            {w.label}
          </button>
        ))}
      </div>
      {error && <div className="error">{error}</div>}
      {!error && points.length === 0 ? (
        <div className="empty">
          No steady {hours}-hour windows yet. This needs logged fires, indoor and outdoor data, and an indoor
          temperature that ends the window within {data?.config.steadyTolC ?? 1} °C of where it started.
        </div>
      ) : (
        !error && (
          <>
            <LineChart
              title="Heat loss UA"
              data={points}
              unit="kW/°C"
              color="var(--series-1)"
              decimals={2}
              smoothMs={0}
              legend={`UA over the previous ${hours} h at each point, steady windows only (wood kWh ÷ degree-hours)`}
            />
            {latest && (
              <p className="tile-sub" style={{ marginTop: 8 }}>
                Latest: {latest.ua!.toFixed(3)} kW/°C, or {latest.kwhPerDegreeDay!.toFixed(1)} kWh per °C-day, from{" "}
                {latest.loads} loads.
                {latest.loads < 6 && " Few loads in the window makes this noisy; try a longer window."}
              </p>
            )}
          </>
        )
      )}
    </section>
  );
}

export function WoodForecastCard({ apiUrl }: { apiUrl: string }) {
  const { data, error } = useApi<WoodForecast>(`${apiUrl}/wood-forecast`);
  const f = data?.forecast ?? null;

  const points = useMemo<Point[]>(
    () => (f?.daily ?? []).map((d) => ({ t: Date.parse(d.t), v: d.remainingCords })),
    [f],
  );
  const maxCords = Math.max(1, Math.ceil(data?.remaining.cords ?? 1));

  return (
    <section className="card">
      <h2>Wood supply forecast</h2>
      {error && <div className="error">{error}</div>}
      {data && (
        <>
          <div className="tiles">
            <div className="tile">
              <div className="tile-label">Wood left</div>
              <div className="tile-value">{data.remaining.cords.toFixed(1)} cords</div>
              <div className="tile-sub">
                of {data.assumptions.cordsPurchased}; {data.used.cords.toFixed(2)} burned in {data.used.loads} loads
              </div>
            </div>
            <div className="tile">
              <div className="tile-label">Runs out</div>
              <div className="tile-value">{f ? (f.runOut ? fmtDate(f.runOut) : "Lasts") : "—"}</div>
              <div className="tile-sub">
                {f
                  ? f.runOut && f.runOutEarliest
                    ? `${fmtDate(f.runOutEarliest)} – ${f.runOutLatest ? fmtDate(f.runOutLatest) : "after season"} (UA ±${Math.round(f.uaSpread * 100)}%)`
                    : `${f.cordsLeftAtSeasonEnd.toFixed(1)} cords left at season end`
                  : "not enough data yet"}
              </div>
            </div>
            <div className="tile">
              <div className="tile-label">Season need</div>
              <div className="tile-value">{f ? `${f.seasonCords.toFixed(1)} cords` : "—"}</div>
              <div className="tile-sub">
                {f && data.estimate?.ua != null ? `UA ${data.estimate.ua.toFixed(3)} kW/°C` : " "}
              </div>
            </div>
          </div>

          {f ? (
            <>
              <LineChart
                title="Wood remaining"
                data={points}
                unit="cords"
                color="var(--accent)"
                decimals={1}
                smoothMs={0}
                dots={false}
                domain={[0, maxCords]}
                tickStep={maxCords > 8 ? 2 : 1}
                legend={`Wood remaining at ${data.assumptions.targetTempF} °F indoors, using last winter's temperatures`}
              />
              {data.estimate?.confidence === "low" && (
                <p className="tile-sub" style={{ marginTop: 8 }}>
                  Low confidence: {data.estimate.confidenceNotes.join("; ")}. The estimate firms up as more fires and
                  colder weather are logged.
                </p>
              )}
            </>
          ) : (
            <div className="empty">{data.reason ?? "No forecast available yet."}</div>
          )}
          <p className="tile-sub" style={{ marginTop: 8 }}>
            Assumes {data.assumptions.cordsPurchased} cords on hand when logging started at{" "}
            {data.assumptions.kgPerCord.toLocaleString()} kg per cord, and heating through May 31.
          </p>
        </>
      )}
    </section>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import LineChart, { type FireMark, type Point } from "@/components/LineChart";
import { HeatLossCard, WoodForecastCard } from "@/components/HeatLossPanels";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3500";
const REFRESH_MS = 10000;

type Reading = { id: string; tempC: number; humidityPct: number; timestamp: string };
type OutdoorReading = Omit<Reading, "id">;

const PRESETS = [
  { key: "1h", label: "1 hour", ms: 3600 * 1000 },
  { key: "6h", label: "6 hours", ms: 6 * 3600 * 1000 },
  { key: "24h", label: "24 hours", ms: 24 * 3600 * 1000 },
  { key: "7d", label: "7 days", ms: 7 * 24 * 3600 * 1000 },
] as const;

type RangeKey = (typeof PRESETS)[number]["key"] | "custom";

// <input type="datetime-local"> value for a Date, in local time.
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Home() {
  const [range, setRange] = useState<RangeKey>("1h");
  const [customStart, setCustomStart] = useState(() => toLocalInput(new Date(Date.now() - 3600 * 1000)));
  const [customEnd, setCustomEnd] = useState(() => toLocalInput(new Date()));
  const [readings, setReadings] = useState<Reading[]>([]);
  const [outdoor, setOutdoor] = useState<OutdoorReading[]>([]);
  const [fires, setFires] = useState<FireMark[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showTable, setShowTable] = useState(false);

  const load = useCallback(async () => {
    let start: Date;
    let end: Date;
    if (range === "custom") {
      start = new Date(customStart);
      end = new Date(customEnd);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return;
    } else {
      end = new Date();
      start = new Date(end.getTime() - PRESETS.find((p) => p.key === range)!.ms);
    }
    try {
      const url = `${API_URL}/data?start=${encodeURIComponent(start.toISOString())}&end=${encodeURIComponent(end.toISOString())}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`);
      const body: { readings: Reading[]; starts: { timestamp: string; event: FireMark["event"] }[]; outdoor: OutdoorReading[] } = await res.json();
      if (!Array.isArray(body?.readings) || !Array.isArray(body?.starts) || !Array.isArray(body?.outdoor)) {
        throw new Error("unexpected /data response (is the API up to date? try docker compose up --build)");
      }
      setReadings(body.readings);
      setOutdoor(body.outdoor);
      setFires(body.starts.map((s) => ({ t: Date.parse(s.timestamp), event: s.event })));
      setError(null);
    } catch (err) {
      setError(`Could not load data from ${API_URL}: ${err instanceof Error ? err.message : err}`);
    } finally {
      setLoading(false);
    }
  }, [range, customStart, customEnd]);

  // Load on change, and keep refreshing while looking at a rolling (non-custom) range.
  useEffect(() => {
    setLoading(true);
    load();
    if (range === "custom") return;
    const id = setInterval(load, REFRESH_MS);
    return () => clearInterval(id);
  }, [load, range]);

  const tempData = useMemo(() => readings.map((r) => ({ t: Date.parse(r.timestamp), v: r.tempC })), [readings]);
  const humData = useMemo(() => readings.map((r) => ({ t: Date.parse(r.timestamp), v: r.humidityPct })), [readings]);
  const outTempData = useMemo<Point[]>(() => outdoor.map((r) => ({ t: Date.parse(r.timestamp), v: r.tempC })), [outdoor]);
  const outHumData = useMemo<Point[]>(() => outdoor.map((r) => ({ t: Date.parse(r.timestamp), v: r.humidityPct })), [outdoor]);
  // Indoor temps sit in 0-30, but outdoor can go below 0 or above 30: widen in steps of 10.
  const tempDomain = useMemo<[number, number]>(() => {
    const vals = outdoor.map((r) => r.tempC);
    return [Math.min(0, Math.floor(Math.min(...vals) / 10) * 10), Math.max(30, Math.ceil(Math.max(...vals) / 10) * 10)];
  }, [outdoor]);
  const latest = readings.length ? readings[readings.length - 1] : null;

  return (
    <main className="page">
      <h1>Temperature Monitor</h1>
      <p className="subtitle">Readings from the Photon + DHT11 sensor</p>

      <div className="toolbar">
        <div className="segmented" role="group" aria-label="Time range">
          {PRESETS.map((p) => (
            <button key={p.key} aria-pressed={range === p.key} onClick={() => setRange(p.key)}>
              {p.label}
            </button>
          ))}
          <button aria-pressed={range === "custom"} onClick={() => setRange("custom")}>
            Custom
          </button>
        </div>
        {range === "custom" && (
          <div className="custom-range">
            <label>
              From{" "}
              <input type="datetime-local" value={customStart} onChange={(e) => setCustomStart(e.target.value)} />
            </label>
            <label>
              To <input type="datetime-local" value={customEnd} onChange={(e) => setCustomEnd(e.target.value)} />
            </label>
          </div>
        )}
      </div>

      {error && <div className="error">{error}</div>}

      <div className="tiles">
        <div className="tile">
          <div className="tile-label">Temperature</div>
          <div className="tile-value">{latest ? `${latest.tempC.toFixed(0)} °C` : "—"}</div>
          <div className="tile-sub">{latest ? `${((latest.tempC * 9) / 5 + 32).toFixed(1)} °F` : ""}</div>
        </div>
        <div className="tile">
          <div className="tile-label">Humidity</div>
          <div className="tile-value">{latest ? `${latest.humidityPct.toFixed(0)} %` : "—"}</div>
          <div className="tile-sub">&nbsp;</div>
        </div>
        <div className="tile">
          <div className="tile-label">Last reading</div>
          <div className="tile-value" style={{ fontSize: 18 }}>
            {latest ? new Date(latest.timestamp).toLocaleTimeString() : "—"}
          </div>
          <div className="tile-sub">{readings.length} readings in range</div>
        </div>
      </div>

      <section className="card">
        <h2>Temperature (°C)</h2>
        {loading && readings.length === 0 ? (
          <div className="empty">Loading…</div>
        ) : (
          <LineChart title="Temperature" data={tempData} outdoor={outTempData} unit="°C" color="var(--series-1)" fires={fires} domain={tempDomain} tickStep={10} />
        )}
      </section>

      <section className="card">
        <h2>Humidity (%)</h2>
        {loading && readings.length === 0 ? (
          <div className="empty">Loading…</div>
        ) : (
          <LineChart title="Humidity" data={humData} outdoor={outHumData} unit="%" color="var(--series-2)" fires={fires} domain={[0, 100]} tickStep={25} />
        )}
      </section>

      <HeatLossCard apiUrl={API_URL} />
      <WoodForecastCard apiUrl={API_URL} />

      <section className="card">
        <button className="link-button" onClick={() => setShowTable((s) => !s)} aria-expanded={showTable}>
          {showTable ? "Hide data table" : "Show data table"}
        </button>
        {showTable && (
          <div className="table-scroll" style={{ marginTop: 12 }}>
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Temp (°C)</th>
                  <th>Humidity (%)</th>
                </tr>
              </thead>
              <tbody>
                {[...readings].reverse().map((r) => (
                  <tr key={r.id}>
                    <td>{new Date(r.timestamp).toLocaleString()}</td>
                    <td>{r.tempC}</td>
                    <td>{r.humidityPct}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

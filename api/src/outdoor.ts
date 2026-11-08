import { pool } from "./db";

// Polls Open-Meteo (free, no API key) for current outdoor conditions at OUTDOOR_LAT /
// OUTDOOR_LON and stores them in outdoor_readings. Open-Meteo refreshes "current"
// data every 15 minutes, so polling more often would only return the same value.
const POLL_INTERVAL_MS = 15 * 60 * 1000;

async function pollOnce(lat: number, lon: number): Promise<void> {
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}` +
    "&current=temperature_2m,relative_humidity_2m&temperature_unit=celsius&timezone=GMT";
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body: any = await res.json();
    const { time, temperature_2m: tempC, relative_humidity_2m: humidityPct } = body?.current ?? {};
    // With timezone=GMT, `time` is the observation time like "2026-11-08T14:30" (UTC).
    const ts = new Date(`${time}Z`);
    if (Number.isNaN(ts.getTime()) || typeof tempC !== "number" || typeof humidityPct !== "number") {
      throw new Error("unexpected response shape");
    }
    // The unique timestamp makes repeat polls of the same observation a no-op.
    await pool.query(
      `INSERT INTO outdoor_readings (temp_c, humidity_pct, timestamp)
       VALUES ($1, $2, $3) ON CONFLICT (timestamp) DO NOTHING`,
      [tempC, humidityPct, ts],
    );
  } catch (err) {
    console.error("Outdoor poll failed:", err instanceof Error ? err.message : err);
  }
}

export function startOutdoorPoller(): void {
  const { OUTDOOR_LAT, OUTDOOR_LON } = process.env;
  if (!OUTDOOR_LAT || !OUTDOOR_LON) {
    console.log("OUTDOOR_LAT/OUTDOOR_LON not set; outdoor polling disabled");
    return;
  }
  const lat = Number(OUTDOOR_LAT);
  const lon = Number(OUTDOOR_LON);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    console.error("OUTDOOR_LAT/OUTDOOR_LON are invalid; outdoor polling disabled");
    return;
  }
  console.log(`Polling outdoor conditions for ${lat}, ${lon} every 15 minutes`);
  void pollOnce(lat, lon);
  setInterval(() => void pollOnce(lat, lon), POLL_INTERVAL_MS);
}

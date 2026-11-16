import { config } from "../config/config";
import { pool } from "../db/db";
import { parseCurrentConditions, parseHourlyTemperatures } from "@temperature-monitor/open-meteo";
import { DAY_MS, dateOfEpochHour, epochHourOf, HOUR_MS } from "../time/time";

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
    const { observedAt, tempC, humidityPct } = parseCurrentConditions(await res.json());
    // The unique timestamp makes repeat polls of the same observation a no-op.
    await pool.query(
      `INSERT INTO outdoor_readings (temp_c, humidity_pct, timestamp)
       VALUES ($1, $2, $3) ON CONFLICT (timestamp) DO NOTHING`,
      [tempC, humidityPct, observedAt],
    );
  } catch (err) {
    console.error("Outdoor poll failed:", err instanceof Error ? err.message : err);
  }
}

// Hourly outdoor temperature, used for degree-hours. Asking for `past_days` heals gaps
// (and backfills history); Open-Meteo's forecast API serves up to 92 past days. Past hours
// are re-upserted because their values get revised slightly after the fact.
const HOURLY_INTERVAL_MS = 60 * 60 * 1000;
const MAX_PAST_DAYS = 92;

// Store the `hourly` block of an Open-Meteo response, skipping forecast hours and missing values.
async function upsertHourly(body: unknown): Promise<void> {
  const { hours: hourDates, tempsC: values } = parseHourlyTemperatures(body, Date.now());
  const hours = hourDates.map((d) => d.toISOString());
  if (hours.length === 0) return;
  await pool.query(
    `INSERT INTO outdoor_hourly (hour, temp_c)
     SELECT * FROM unnest($1::timestamptz[], $2::float8[])
     ON CONFLICT (hour) DO UPDATE SET temp_c = EXCLUDED.temp_c`,
    [hours, values],
  );
}

// Historical hourly temperatures (Open-Meteo archive, ~5 day lag) for [from, to), stored in
// outdoor_hourly. Skips the download if the range is already (almost) fully stored.
const historyInFlight = new Map<string, Promise<void>>();

export function ensureHourlyHistory(lat: number, lon: number, fromHour: number, toHour: number): Promise<void> {
  const key = `${lat},${lon},${fromHour},${toHour}`;
  let p = historyInFlight.get(key);
  if (!p) {
    p = loadHistory(lat, lon, fromHour, toHour).finally(() => historyInFlight.delete(key));
    historyInFlight.set(key, p);
  }
  return p;
}

async function loadHistory(lat: number, lon: number, fromHour: number, toHour: number): Promise<void> {
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM outdoor_hourly WHERE hour >= $1 AND hour < $2`,
    [dateOfEpochHour(fromHour), dateOfEpochHour(toHour)],
  );
  if (rows[0].n >= (toHour - fromHour) * 0.98) return;

  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const lastArchiveDay = Date.now() - 6 * DAY_MS; // archive data lags by a few days
  const url =
    "https://archive-api.open-meteo.com/v1/archive" +
    `?latitude=${lat}&longitude=${lon}` +
    `&start_date=${day(fromHour * HOUR_MS)}&end_date=${day(Math.min((toHour - 1) * HOUR_MS, lastArchiveDay))}` +
    "&hourly=temperature_2m&temperature_unit=celsius&timezone=GMT";
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Open-Meteo archive HTTP ${res.status}`);
  await upsertHourly(await res.json());
}

// Make sure outdoor_hourly covers [fromHour, now): Open-Meteo's forecast API serves the last
// 92 days, the archive API anything older (minus a few days of lag).
export async function ensureRecentHourly(lat: number, lon: number, fromHour: number): Promise<void> {
  const nowHour = epochHourOf(Date.now());
  const { rows } = await pool.query(
    `SELECT count(*)::int AS n FROM outdoor_hourly WHERE hour >= $1 AND hour < $2`,
    [dateOfEpochHour(fromHour), dateOfEpochHour(nowHour)],
  );
  if (rows[0].n >= (nowHour - fromHour) * 0.98) return;
  const recentFrom = nowHour - MAX_PAST_DAYS * 24;
  if (fromHour < recentFrom) await ensureHourlyHistory(lat, lon, fromHour, recentFrom);
  await pollHourly(lat, lon, Math.min(MAX_PAST_DAYS, Math.ceil((nowHour - fromHour) / 24) + 1));
}

async function pollHourly(lat: number, lon: number, pastDays: number): Promise<void> {
  const url =
    "https://api.open-meteo.com/v1/forecast" +
    `?latitude=${lat}&longitude=${lon}` +
    `&hourly=temperature_2m&past_days=${pastDays}&forecast_days=1&temperature_unit=celsius&timezone=GMT`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await upsertHourly(await res.json());
  } catch (err) {
    console.error("Hourly outdoor poll failed:", err instanceof Error ? err.message : err);
  }
}

// On startup, cover the span since the first indoor reading (so history gets backfilled).
async function startupPastDays(): Promise<number> {
  try {
    const { rows } = await pool.query(`SELECT min(timestamp) AS first FROM readings`);
    if (rows[0]?.first) {
      const days = Math.ceil((Date.now() - new Date(rows[0].first).getTime()) / DAY_MS) + 1;
      return Math.min(MAX_PAST_DAYS, Math.max(2, days));
    }
  } catch {
    // fall through to the default
  }
  return 2;
}

export function startOutdoorPoller(): void {
  if (!config.outdoor) {
    console.log("OUTDOOR_LAT/OUTDOOR_LON not set; outdoor polling disabled");
    return;
  }
  const { lat, lon } = config.outdoor;
  console.log(`Polling outdoor conditions for ${lat}, ${lon} every 15 minutes`);
  void pollOnce(lat, lon);
  setInterval(() => void pollOnce(lat, lon), POLL_INTERVAL_MS);
  void startupPastDays().then((days) => pollHourly(lat, lon, days));
  setInterval(() => void pollHourly(lat, lon, 2), HOURLY_INTERVAL_MS);
}

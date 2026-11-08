import { Request, Response } from "express";
import { pool } from "./db";
import { computeHeatLoss, WoodConfig } from "./heatLossCalc";

const HOUR_MS = 3600_000;
const MAX_WINDOWS = 2000;
const MIN_COVERAGE = 0.8;

// An unset or blank env var falls back to the default.
export function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
}

export function woodConfig(): WoodConfig {
  const cfg = {
    kgPerLoad: envNumber("WOOD_KG_PER_LOAD", 9),
    kwhPerKg: envNumber("WOOD_KWH_PER_KG", 4.7),
    efficiency: envNumber("STOVE_EFFICIENCY", 0.72),
  };
  if (cfg.efficiency > 1) throw new Error("STOVE_EFFICIENCY must be between 0 and 1");
  return cfg;
}

function parseDate(value: unknown): Date | null | undefined {
  if (value === undefined || value === "") return undefined;
  if (typeof value !== "string") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

// GET /heat-loss?windowHours=48&start=<ISO>&end=<ISO>&steadyOnly=1
// Rolling UA (kW/degC) from wood-stove loads: one window per hour, each window ending
// at an hour boundary within [start, end]. Defaults: 48 h windows over the last 14 days.
export async function heatLossHandler(req: Request, res: Response) {
  const windowHours = req.query.windowHours === undefined ? 48 : Number(req.query.windowHours);
  if (!Number.isInteger(windowHours) || windowHours < 4 || windowHours > 24 * 30) {
    res.status(400).json({ error: "windowHours must be an integer between 4 and 720" });
    return;
  }
  const start = parseDate(req.query.start);
  const end = parseDate(req.query.end);
  if (start === null || end === null) {
    res.status(400).json({ error: "start and end must be ISO-8601 date strings" });
    return;
  }

  const now = Date.now();
  const lastEndHour = Math.floor((end ? end.getTime() : now) / HOUR_MS);
  const firstEndHour = Math.ceil((start ? start.getTime() : lastEndHour * HOUR_MS - 14 * 24 * HOUR_MS) / HOUR_MS);
  if (firstEndHour > lastEndHour) {
    res.status(400).json({ error: "start must be before end" });
    return;
  }
  if (lastEndHour - firstEndHour + 1 > MAX_WINDOWS) {
    res.status(400).json({ error: `range too large (max ${MAX_WINDOWS} hourly windows)` });
    return;
  }

  let wood: WoodConfig;
  try {
    wood = woodConfig();
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : "bad wood config" });
    return;
  }
  const steadyTolC = envNumber("STEADY_TOLERANCE_C", 1);

  // Fetch everything from the first window's start up to the last window's end.
  const from = new Date((firstEndHour - windowHours) * HOUR_MS);
  const to = new Date(lastEndHour * HOUR_MS);
  try {
    const [indoorRes, outdoorRes, startsRes] = await Promise.all([
      pool.query(
        `SELECT floor(extract(epoch FROM timestamp) / 3600)::bigint AS h, avg(temp_c) AS t
         FROM readings WHERE timestamp >= $1 AND timestamp < $2 GROUP BY 1`,
        [from, to],
      ),
      pool.query(
        `SELECT floor(extract(epoch FROM hour) / 3600)::bigint AS h, temp_c AS t
         FROM outdoor_hourly WHERE hour >= $1 AND hour < $2`,
        [from, to],
      ),
      pool.query(
        `SELECT floor(extract(epoch FROM timestamp) / 3600)::bigint AS h
         FROM fire_starts WHERE timestamp >= $1 AND timestamp < $2`,
        [from, to],
      ),
    ]);

    const toMap = (rows: { h: string; t: number }[]) => new Map(rows.map((r) => [Number(r.h), Number(r.t)]));
    let windows = computeHeatLoss({
      windowHours,
      firstEndHour,
      lastEndHour,
      indoor: toMap(indoorRes.rows),
      outdoor: toMap(outdoorRes.rows),
      loadHours: startsRes.rows.map((r) => Number(r.h)),
      wood,
      steadyTolC,
      minCoverage: MIN_COVERAGE,
    });
    if (req.query.steadyOnly === "1" || req.query.steadyOnly === "true") {
      windows = windows.filter((w) => w.steady);
    }

    res.json({
      config: { ...wood, kwhPerLoad: wood.kgPerLoad * wood.kwhPerKg * wood.efficiency, windowHours, steadyTolC },
      windows,
    });
  } catch (err) {
    console.error("Failed to compute heat loss:", err);
    res.status(500).json({ error: "failed to compute heat loss" });
  }
}

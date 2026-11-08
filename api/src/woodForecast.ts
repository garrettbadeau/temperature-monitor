import { Request, Response } from "express";
import { pool } from "./db";
import { computeHeatLoss } from "./heatLossCalc";
import { envNumber, woodConfig } from "./heatLoss";
import { ensureHourlyHistory, ensureRecentHourly } from "./outdoor";
import { cumulativeDegreeHours, dailyRemainingCords, runOutHour, seasonEndHour, shiftBackOneYear } from "./woodForecastCalc";

const HOUR_MS = 3600_000;
const MIN_SPAN_HOURS = 24; // need at least a day between the first fire and now
const UA_SPREAD = 0.2; // the run-out range reruns the forecast with UA +/- 20%
const MIN_HISTORY_COVERAGE = 0.9;

function numberParam(value: unknown, name: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
}

// GET /wood-forecast[?cords=5&targetF=70&ua=<kW/degC>]
// Estimates when the wood runs out: measured UA (all data since the first fire) x
// degree-hours from last winter's temperatures at the target indoor temperature, applied
// to the wood left (purchased minus what the logged loads have burned).
export async function woodForecastHandler(req: Request, res: Response) {
  try {
    const wood = woodConfig();
    const kgPerCord = envNumber("WOOD_KG_PER_CORD", 1400);
    const cordsPurchased = numberParam(req.query.cords, "cords") ?? envNumber("WOOD_PURCHASED_CORDS", 5);
    const targetF = numberParam(req.query.targetF, "targetF") ?? envNumber("TARGET_INDOOR_F", 70);
    const uaOverride = numberParam(req.query.ua, "ua");
    const targetC = ((targetF - 32) * 5) / 9;
    const kwhPerKg = wood.kwhPerKg * wood.efficiency; // delivered heat per kg of wood
    const kwhPerCord = kgPerCord * kwhPerKg;
    const kwhPerLoad = wood.kgPerLoad * kwhPerKg;

    const lat = Number(process.env.OUTDOOR_LAT);
    const lon = Number(process.env.OUTDOOR_LON);
    if (!process.env.OUTDOOR_LAT || !process.env.OUTDOOR_LON || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      res.status(400).json({ error: "OUTDOOR_LAT and OUTDOOR_LON must be set" });
      return;
    }

    const now = new Date();
    const nowHour = Math.floor(now.getTime() / HOUR_MS);
    const startHour = Math.ceil(now.getTime() / HOUR_MS); // simulate from the next hour boundary
    const endHour = seasonEndHour(now);

    // Wood burned so far, and the measurement window: first logged fire until the last full hour.
    const { rows } = await pool.query(`SELECT count(*)::int AS loads, min(timestamp) AS first FROM fire_starts`);
    const loads: number = rows[0].loads;
    const firstHour = rows[0].first ? Math.floor(new Date(rows[0].first).getTime() / HOUR_MS) : null;
    const usedKg = loads * wood.kgPerLoad;
    const used = { loads, kg: usedKg, cords: usedKg / kgPerCord };
    const remainingKwh = Math.max(0, cordsPurchased * kwhPerCord - loads * kwhPerLoad);
    const remaining = { cords: remainingKwh / kwhPerCord, kg: remainingKwh / kwhPerKg, kwh: remainingKwh };

    const assumptions = {
      cordsPurchased,
      kgPerCord,
      kwhPerCordDelivered: kwhPerCord,
      targetTempF: targetF,
      targetTempC: targetC,
      seasonEnd: new Date(endHour * HOUR_MS).toISOString(),
    };
    const unavailable = (reason: string, estimate: unknown = null) =>
      res.json({ assumptions, estimate, used, remaining, forecast: null, reason });

    // 1. UA from everything collected so far.
    let ua = uaOverride ?? null;
    let estimate: Record<string, unknown> | null = null;
    if (uaOverride === undefined) {
      if (firstHour === null || nowHour - firstHour < MIN_SPAN_HOURS) {
        unavailable(`Need at least ${MIN_SPAN_HOURS} hours of data after the first logged fire to measure UA.`);
        return;
      }
      const span = nowHour - firstHour;
      await ensureRecentHourly(lat, lon, firstHour); // heal gaps in this year's outdoor data
      const from = new Date(firstHour * HOUR_MS);
      const to = new Date(nowHour * HOUR_MS);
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
      const toMap = (r: { h: string; t: number }[]) => new Map(r.map((x) => [Number(x.h), Number(x.t)]));
      const [w] = computeHeatLoss({
        windowHours: span,
        firstEndHour: nowHour,
        lastEndHour: nowHour,
        indoor: toMap(indoorRes.rows),
        outdoor: toMap(outdoorRes.rows),
        loadHours: startsRes.rows.map((r) => Number(r.h)),
        wood,
        steadyTolC: envNumber("STEADY_TOLERANCE_C", 1),
        minCoverage: 0.8,
      });
      const reasons: string[] = [];
      if (w.loads < 20) reasons.push(`only ${w.loads} logged loads`);
      if (span < 7 * 24) reasons.push(`only ${(span / 24).toFixed(1)} days of data`);
      if (!w.steady) reasons.push("indoor temperature changed over the period");
      estimate = {
        ua: w.ua,
        loads: w.loads,
        spanHours: span,
        degreeHours: w.degreeHours,
        coverage: w.coverage,
        indoorDeltaC: w.indoorDeltaC,
        steady: w.steady,
        confidence: reasons.length ? "low" : "ok",
        confidenceNotes: reasons,
      };
      ua = w.ua;
      if (ua === null) {
        unavailable("Not enough overlapping indoor and outdoor data to measure UA (need 80% of hours).", estimate);
        return;
      }
    } else {
      estimate = { ua: uaOverride, override: true, confidence: "ok", confidenceNotes: [] };
    }

    // 2. Last winter's temperatures for the same calendar hours.
    const histFrom = shiftBackOneYear(startHour);
    const histTo = shiftBackOneYear(endHour);
    try {
      await ensureHourlyHistory(lat, lon, histFrom, histTo);
    } catch (err) {
      console.error("Failed to load historical temperatures:", err);
      unavailable("Could not load last winter's temperatures from Open-Meteo.", estimate);
      return;
    }
    const histRes = await pool.query(
      `SELECT floor(extract(epoch FROM hour) / 3600)::bigint AS h, temp_c AS t
       FROM outdoor_hourly WHERE hour >= $1 AND hour < $2`,
      [new Date(histFrom * HOUR_MS), new Date(histTo * HOUR_MS)],
    );
    const historical = new Map<number, number>(histRes.rows.map((r) => [Number(r.h), Number(r.t)]));
    if (historical.size < (histTo - histFrom) * MIN_HISTORY_COVERAGE) {
      unavailable("Last winter's temperature data is incomplete.", estimate);
      return;
    }

    // 3. Simulate the rest of the season.
    const { cum, missingHours } = cumulativeDegreeHours(startHour, endHour, targetC, historical);
    const iso = (h: number | null) => (h === null ? null : new Date(h * HOUR_MS).toISOString());
    const seasonKwh = ua! * (cum.length ? cum[cum.length - 1] : 0);

    res.json({
      assumptions,
      estimate,
      used,
      remaining,
      forecast: {
        runOut: iso(runOutHour(cum, startHour, remainingKwh, ua!)),
        // A leakier house (UA +20%) runs out sooner; a tighter one (UA -20%) later.
        runOutEarliest: iso(runOutHour(cum, startHour, remainingKwh, ua! * (1 + UA_SPREAD))),
        runOutLatest: iso(runOutHour(cum, startHour, remainingKwh, ua! * (1 - UA_SPREAD))),
        uaSpread: UA_SPREAD,
        seasonCords: seasonKwh / kwhPerCord,
        cordsLeftAtSeasonEnd: Math.max(0, remainingKwh - seasonKwh) / kwhPerCord,
        missingHours,
        daily: dailyRemainingCords(cum, startHour, ua!, remainingKwh, kwhPerCord),
      },
    });
  } catch (err) {
    if (err instanceof Error && /must be a positive number|must be between/.test(err.message)) {
      res.status(400).json({ error: err.message });
      return;
    }
    console.error("Failed to compute wood forecast:", err);
    res.status(500).json({ error: "failed to compute wood forecast" });
  }
}

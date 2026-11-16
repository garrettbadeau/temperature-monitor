import { Request, Response } from "express";
import type {
  Forecast,
  GetWoodForecastParams,
  MeasuredUaEstimate,
  OverriddenUaEstimate,
  WoodForecastResponse,
} from "@temperature-monitor/openapi";
import { config } from "../config/config";
import { pool } from "../db/db";
import { computeHeatLoss } from "../heatLoss/heatLossCalc";
import { loadHeatLossInputs, loadOutdoorHourly } from "../data/hourlyData";
import { ensureHourlyHistory, ensureRecentHourly } from "../outdoor/outdoor";
import { withErrorHandling } from "../http/requestParsing";
import { epochHourOf, isoOfEpochHour } from "../time/time";
import {
  cumulativeDegreeHours,
  dailyRemainingCords,
  runOutHour,
  seasonEndHour,
  shiftBackOneYear,
} from "./woodForecastCalc";

type UaEstimate = MeasuredUaEstimate | OverriddenUaEstimate;

const MIN_SPAN_HOURS = 24; // need at least a day between the first fire and now
const UA_SPREAD = 0.2; // the run-out range reruns the forecast with UA +/- 20%
const MIN_HISTORY_COVERAGE = 0.9;
const MIN_MEASUREMENT_COVERAGE = 0.8;
const LOW_CONFIDENCE_LOADS = 20;
const LOW_CONFIDENCE_SPAN_HOURS = 7 * 24;

type Inventory = {
  used: WoodForecastResponse["used"];
  remaining: WoodForecastResponse["remaining"];
  firstFireHour: number | null;
  // Energy figures the later steps need.
  deliveredKwhPerKg: number;
  deliveredKwhPerCord: number;
};

// Wood burned so far (logged loads) and what is left of the purchased supply.
async function loadInventory(cordsPurchased: number): Promise<Inventory> {
  const { wood } = config;
  const deliveredKwhPerKg = wood.kwhPerKg * wood.efficiency;
  const deliveredKwhPerCord = wood.kgPerCord * deliveredKwhPerKg;
  const deliveredKwhPerLoad = wood.kgPerLoad * deliveredKwhPerKg;

  const { rows } = await pool.query(`SELECT count(*)::int AS loads, min(timestamp) AS first FROM fire_starts`);
  const loads: number = rows[0].loads;
  const firstFireHour: number | null = rows[0].first ? epochHourOf(new Date(rows[0].first)) : null;
  const usedKg = loads * wood.kgPerLoad;
  const remainingKwh = Math.max(0, cordsPurchased * deliveredKwhPerCord - loads * deliveredKwhPerLoad);
  return {
    used: { loads, kg: usedKg, cords: usedKg / wood.kgPerCord },
    remaining: { cords: remainingKwh / deliveredKwhPerCord, kg: remainingKwh / deliveredKwhPerKg, kwh: remainingKwh },
    firstFireHour,
    deliveredKwhPerKg,
    deliveredKwhPerCord,
  };
}

// UA measured over [firstFireHour, nowHour): all data collected so far, as one window.
async function measureUa(firstFireHour: number, nowHour: number, lat: number, lon: number): Promise<MeasuredUaEstimate> {
  const spanHours = nowHour - firstFireHour;
  await ensureRecentHourly(lat, lon, firstFireHour); // heal gaps in this year's outdoor data
  const data = await loadHeatLossInputs(firstFireHour, nowHour);
  const [measurement] = computeHeatLoss({
    windowHours: spanHours,
    firstEndHour: nowHour,
    lastEndHour: nowHour,
    ...data,
    wood: config.wood,
    steadyTolC: config.steadyToleranceC,
    minCoverage: MIN_MEASUREMENT_COVERAGE,
  });

  const notes: string[] = [];
  if (measurement.loads < LOW_CONFIDENCE_LOADS) notes.push(`only ${measurement.loads} logged loads`);
  if (spanHours < LOW_CONFIDENCE_SPAN_HOURS) notes.push(`only ${(spanHours / 24).toFixed(1)} days of data`);
  if (!measurement.steady) notes.push("indoor temperature changed over the period");
  return {
    ua: measurement.ua,
    loads: measurement.loads,
    spanHours,
    degreeHours: measurement.degreeHours,
    coverage: measurement.coverage,
    indoorDeltaC: measurement.indoorDeltaC,
    steady: measurement.steady,
    confidence: notes.length ? "low" : "ok",
    confidenceNotes: notes,
  };
}

// Last winter's temperatures for the same calendar hours as [startHour, endHour), or an
// explanation of why they are unavailable.
async function loadHistoricalTemperatures(
  lat: number,
  lon: number,
  startHour: number,
  endHour: number,
): Promise<{ temperatures: Map<number, number> } | { unavailable: string }> {
  const historyFrom = shiftBackOneYear(startHour);
  const historyTo = shiftBackOneYear(endHour);
  try {
    await ensureHourlyHistory(lat, lon, historyFrom, historyTo);
  } catch (err) {
    console.error("Failed to load historical temperatures:", err);
    return { unavailable: "Could not load last winter's temperatures from Open-Meteo." };
  }
  const temperatures = await loadOutdoorHourly(historyFrom, historyTo);
  if (temperatures.size < (historyTo - historyFrom) * MIN_HISTORY_COVERAGE) {
    return { unavailable: "Last winter's temperature data is incomplete." };
  }
  return { temperatures };
}

// Simulate the rest of the season at the given UA.
function simulateSeason(
  ua: number,
  startHour: number,
  endHour: number,
  targetC: number,
  historical: Map<number, number>,
  remainingKwh: number,
  deliveredKwhPerCord: number,
): Forecast {
  const { cum: cumulativeDegreeHoursByHour, missingHours } = cumulativeDegreeHours(startHour, endHour, targetC, historical);
  const seasonDegreeHours = cumulativeDegreeHoursByHour.length
    ? cumulativeDegreeHoursByHour[cumulativeDegreeHoursByHour.length - 1]
    : 0;
  const seasonKwh = ua * seasonDegreeHours;
  const runOutIso = (uaForRun: number) => {
    const hour = runOutHour(cumulativeDegreeHoursByHour, startHour, remainingKwh, uaForRun);
    return hour === null ? null : isoOfEpochHour(hour);
  };
  return {
    runOut: runOutIso(ua),
    // A leakier house (UA +20%) runs out sooner; a tighter one (UA -20%) later.
    runOutEarliest: runOutIso(ua * (1 + UA_SPREAD)),
    runOutLatest: runOutIso(ua * (1 - UA_SPREAD)),
    uaSpread: UA_SPREAD,
    seasonCords: seasonKwh / deliveredKwhPerCord,
    cordsLeftAtSeasonEnd: Math.max(0, remainingKwh - seasonKwh) / deliveredKwhPerCord,
    missingHours,
    daily: dailyRemainingCords(cumulativeDegreeHoursByHour, startHour, ua, remainingKwh, deliveredKwhPerCord),
  };
}

// GET /wood-forecast[?cords=5&targetF=70&ua=<kW/degC>]
// Estimates when the wood runs out: measured UA (all data since the first fire) x
// degree-hours from last winter's temperatures at the target indoor temperature, applied
// to the wood left (purchased minus what the logged loads have burned).
export const woodForecastHandler = withErrorHandling("failed to compute wood forecast", async (req: Request, res: Response) => {
  // Types and bounds were validated and coerced by express-openapi-validator.
  const query = req.query as GetWoodForecastParams;
  const cordsPurchased = query.cords ?? config.wood.purchasedCords;
  const targetF = query.targetF ?? config.targetIndoorF;
  const uaOverride = query.ua;
  if (!config.outdoor) {
    res.status(503).json({ error: "OUTDOOR_LAT and OUTDOOR_LON must be set on the server" });
    return;
  }
  const { lat, lon } = config.outdoor;
  const targetC = ((targetF - 32) * 5) / 9;

  const now = new Date();
  const nowHour = epochHourOf(now);
  const startHour = Math.ceil(now.getTime() / 3_600_000); // simulate from the next hour boundary
  const endHour = seasonEndHour(now);

  const inventory = await loadInventory(cordsPurchased);
  const base = {
    assumptions: {
      cordsPurchased,
      kgPerCord: config.wood.kgPerCord,
      kwhPerCordDelivered: inventory.deliveredKwhPerCord,
      targetTempF: targetF,
      targetTempC: targetC,
      seasonEnd: isoOfEpochHour(endHour),
    },
    used: inventory.used,
    remaining: inventory.remaining,
  };
  const unavailable = (reason: string, estimate: UaEstimate | null = null): WoodForecastResponse => ({
    ...base,
    estimate,
    forecast: null,
    reason,
  });

  // 1. UA: the caller's override, or measured from everything collected so far.
  let estimate: UaEstimate;
  if (uaOverride !== undefined) {
    estimate = { ua: uaOverride, override: true, confidence: "ok", confidenceNotes: [] };
  } else {
    const { firstFireHour } = inventory;
    if (firstFireHour === null || nowHour - firstFireHour < MIN_SPAN_HOURS) {
      res.json(unavailable(`Need at least ${MIN_SPAN_HOURS} hours of data after the first logged fire to measure UA.`));
      return;
    }
    estimate = await measureUa(firstFireHour, nowHour, lat, lon);
  }
  if (estimate.ua === null) {
    res.json(unavailable("Not enough overlapping indoor and outdoor data to measure UA (need 80% of hours).", estimate));
    return;
  }

  // 2. Last winter's temperatures for the same calendar hours.
  const history = await loadHistoricalTemperatures(lat, lon, startHour, endHour);
  if ("unavailable" in history) {
    res.json(unavailable(history.unavailable, estimate));
    return;
  }

  // 3. Simulate the rest of the season.
  const forecast = simulateSeason(
    estimate.ua,
    startHour,
    endHour,
    targetC,
    history.temperatures,
    inventory.remaining.kwh,
    inventory.deliveredKwhPerCord,
  );
  res.json({ ...base, estimate, forecast } satisfies WoodForecastResponse);
});

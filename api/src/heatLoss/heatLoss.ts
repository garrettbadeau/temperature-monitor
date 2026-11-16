import { Request, Response } from "express";
import { config } from "../config/config";
import { loadHeatLossInputs } from "../data/hourlyData";
import { computeHeatLoss } from "./heatLossCalc";
import type { GetHeatLossParams, HeatLossResponse } from "@temperature-monitor/openapi";
import { parseTimeRange, ValidationError, withErrorHandling } from "../http/requestParsing";
import { DAY_MS, epochHourOf, HOUR_MS } from "../time/time";

const MAX_WINDOWS = 2000;
const MIN_COVERAGE = 0.8;
const DEFAULT_WINDOW_HOURS = 48;
const DEFAULT_RANGE_DAYS = 14;

// First and last window-end hours (both inclusive) for the requested range.
function windowEndRange(start: Date | undefined, end: Date | undefined): { firstEndHour: number; lastEndHour: number } {
  const lastEndHour = epochHourOf(end ?? Date.now());
  const firstEndHour = Math.ceil((start ? start.getTime() : lastEndHour * HOUR_MS - DEFAULT_RANGE_DAYS * DAY_MS) / HOUR_MS);
  if (firstEndHour > lastEndHour) throw new ValidationError("start must be before end");
  if (lastEndHour - firstEndHour + 1 > MAX_WINDOWS) {
    throw new ValidationError(`range too large (max ${MAX_WINDOWS} hourly windows)`);
  }
  return { firstEndHour, lastEndHour };
}

// GET /heat-loss?windowHours=48&start=<ISO>&end=<ISO>&steadyOnly=1
// Rolling UA (kW/degC) from wood-stove loads: one window per hour, each window ending
// at an hour boundary within [start, end]. Defaults: 48 h windows over the last 14 days.
export const heatLossHandler = withErrorHandling("failed to compute heat loss", async (req: Request, res: Response) => {
  // Types, bounds and defaults were validated and coerced by express-openapi-validator.
  const query = req.query as GetHeatLossParams;
  const windowHours = query.windowHours ?? DEFAULT_WINDOW_HOURS;
  const { start, end } = parseTimeRange(query);
  const { firstEndHour, lastEndHour } = windowEndRange(start, end);
  const { wood, steadyToleranceC } = config;

  // Load everything from the first window's start up to the last window's end.
  const data = await loadHeatLossInputs(firstEndHour - windowHours, lastEndHour);
  let windows = computeHeatLoss({
    windowHours,
    firstEndHour,
    lastEndHour,
    ...data,
    wood,
    steadyTolC: steadyToleranceC,
    minCoverage: MIN_COVERAGE,
  });
  if (query.steadyOnly) windows = windows.filter((w) => w.steady);

  const body: HeatLossResponse = {
    config: {
      kgPerLoad: wood.kgPerLoad,
      kwhPerKg: wood.kwhPerKg,
      efficiency: wood.efficiency,
      kwhPerLoad: wood.kgPerLoad * wood.kwhPerKg * wood.efficiency,
      windowHours,
      steadyTolC: steadyToleranceC,
    },
    windows,
  };
  res.json(body);
});

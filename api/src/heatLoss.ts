import { Request, Response } from "express";
import { config } from "./config";
import { loadHeatLossInputs } from "./hourlyData";
import { computeHeatLoss } from "./heatLossCalc";
import { optionalDate, optionalFlag, optionalInteger, ValidationError, withErrorHandling } from "./requestParsing";
import { DAY_MS, epochHourOf, HOUR_MS } from "./time";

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
  const windowHours = optionalInteger(req.query.windowHours, "windowHours", 4, 24 * 30) ?? DEFAULT_WINDOW_HOURS;
  const { firstEndHour, lastEndHour } = windowEndRange(
    optionalDate(req.query.start, "start"),
    optionalDate(req.query.end, "end"),
  );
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
  if (optionalFlag(req.query.steadyOnly)) windows = windows.filter((w) => w.steady);

  res.json({
    config: {
      kgPerLoad: wood.kgPerLoad,
      kwhPerKg: wood.kwhPerKg,
      efficiency: wood.efficiency,
      kwhPerLoad: wood.kgPerLoad * wood.kwhPerKg * wood.efficiency,
      windowHours,
      steadyTolC: steadyToleranceC,
    },
    windows,
  });
});

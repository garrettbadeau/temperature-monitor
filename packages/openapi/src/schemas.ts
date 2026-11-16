// Zod schemas for the API's request bodies and responses. They are the single source for
// the TypeScript types and for the OpenAPI document (see openapi.ts).
import { extendZodWithOpenApi } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";

extendZodWithOpenApi(z);

const iso = z.string().datetime({ offset: true });

export const ErrorResponse = z.object({ error: z.string() }).openapi("ErrorResponse");

// --- POST /capture ---
export const CaptureBody = z
  .object({
    tempC: z.number(),
    humidityPct: z.number().min(0).max(100),
    timestamp: iso.optional().openapi({ description: "Defaults to the current server time." }),
  })
  .openapi("CaptureBody");

export const Reading = z
  .object({ id: z.string(), tempC: z.number(), humidityPct: z.number(), timestamp: iso })
  .openapi("Reading");

// --- POST /start-fire ---
export const FIRE_EVENTS = ["cold-start", "stoke"] as const;
export const StartFireBody = z.object({ event: z.enum(FIRE_EVENTS).default("stoke") }).openapi("StartFireBody");
export const FireStart = z
  .object({ id: z.string(), event: z.enum(FIRE_EVENTS), timestamp: iso })
  .openapi("FireStart");

// --- GET /data ---
export const OutdoorReading = z
  .object({ tempC: z.number(), humidityPct: z.number(), timestamp: iso })
  .openapi("OutdoorReading");
export const DataResponse = z
  .object({ readings: z.array(Reading), starts: z.array(FireStart), outdoor: z.array(OutdoorReading) })
  .openapi("DataResponse");

// --- GET /heat-loss ---
export const HeatLossWindow = z
  .object({
    windowStart: iso,
    windowEnd: iso,
    loads: z.number(),
    woodKwh: z.number(),
    degreeHours: z.number(),
    coverage: z.number(),
    indoorDeltaC: z.number().nullable(),
    steady: z.boolean(),
    ua: z.number().nullable().openapi({ description: "kW per degC" }),
    kwhPerDegreeDay: z.number().nullable(),
    loadsPer100DegreeHours: z.number().nullable(),
  })
  .openapi("HeatLossWindow");
export const HeatLossResponse = z
  .object({
    config: z.object({
      kgPerLoad: z.number(),
      kwhPerKg: z.number(),
      efficiency: z.number(),
      kwhPerLoad: z.number(),
      windowHours: z.number(),
      steadyTolC: z.number(),
    }),
    windows: z.array(HeatLossWindow),
  })
  .openapi("HeatLossResponse");

// --- GET /wood-forecast ---
const Confidence = z.enum(["ok", "low"]);

/** UA measured from logged loads since the first fire. */
export const MeasuredUaEstimate = z
  .object({
    ua: z.number().nullable().openapi({ description: "kW per degC; null when overlapping indoor/outdoor data is too sparse" }),
    loads: z.number(),
    spanHours: z.number(),
    degreeHours: z.number(),
    coverage: z.number(),
    indoorDeltaC: z.number().nullable(),
    steady: z.boolean(),
    confidence: Confidence,
    confidenceNotes: z.array(z.string()),
  })
  .openapi("MeasuredUaEstimate");

/** UA supplied by the caller via ?ua=. */
export const OverriddenUaEstimate = z
  .object({
    ua: z.number(),
    override: z.literal(true),
    confidence: z.literal("ok"),
    confidenceNotes: z.array(z.string()),
  })
  .openapi("OverriddenUaEstimate");

export const UaEstimate = z.union([MeasuredUaEstimate, OverriddenUaEstimate]);

export const Forecast = z
  .object({
    runOut: iso.nullable().openapi({ description: "null when the wood lasts past the season end" }),
    runOutEarliest: iso.nullable(),
    runOutLatest: iso.nullable(),
    uaSpread: z.number(),
    seasonCords: z.number(),
    cordsLeftAtSeasonEnd: z.number(),
    missingHours: z.number(),
    daily: z.array(z.object({ t: iso, remainingCords: z.number() })),
  })
  .openapi("Forecast");

const ForecastCommon = z.object({
  assumptions: z.object({
    cordsPurchased: z.number(),
    kgPerCord: z.number(),
    kwhPerCordDelivered: z.number(),
    targetTempF: z.number(),
    targetTempC: z.number(),
    seasonEnd: iso,
  }),
  used: z.object({ loads: z.number(), kg: z.number(), cords: z.number() }),
  remaining: z.object({ cords: z.number(), kg: z.number(), kwh: z.number() }),
});

export const WoodForecastResponse = z
  .union([
    ForecastCommon.extend({ estimate: UaEstimate, forecast: Forecast }),
    ForecastCommon.extend({ estimate: UaEstimate.nullable(), forecast: z.null(), reason: z.string() }),
  ])
  .openapi("WoodForecastResponse");

// Types share their schema's name (value and type namespaces are separate).
export type MeasuredUaEstimate = z.infer<typeof MeasuredUaEstimate>;
export type OverriddenUaEstimate = z.infer<typeof OverriddenUaEstimate>;
export type UaEstimate = z.infer<typeof UaEstimate>;
export type Forecast = z.infer<typeof Forecast>;
export type WoodForecastResponse = z.infer<typeof WoodForecastResponse>;
export type HeatLossResponse = z.infer<typeof HeatLossResponse>;

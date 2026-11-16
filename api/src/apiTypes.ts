// TypeScript types of the API's responses, inferred from the zod schemas in schemas.ts.
import type { z } from "zod";
import type * as s from "./schemas";

export type MeasuredUaEstimate = z.infer<typeof s.MeasuredUaEstimate>;
export type OverriddenUaEstimate = z.infer<typeof s.OverriddenUaEstimate>;
export type UaEstimate = z.infer<typeof s.UaEstimate>;
export type Forecast = z.infer<typeof s.Forecast>;
export type WoodForecastResponse = z.infer<typeof s.WoodForecastResponse>;
export type HeatLossResponse = z.infer<typeof s.HeatLossResponse>;

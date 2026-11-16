// Builds the OpenAPI 3.1 document from the zod schemas. Served at GET /openapi.json and
// written to ../openapi.json by `npm run openapi` (the web app generates its types from it).
import { OpenApiGeneratorV31, OpenAPIRegistry } from "@asteasolutions/zod-to-openapi";
import { z } from "zod";
import * as s from "./schemas";

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const error = (description: string) => json(s.ErrorResponse, description);

const timeRange = {
  start: z.string().datetime().optional().openapi({ description: "Inclusive lower bound (ISO-8601)." }),
  end: z.string().datetime().optional().openapi({ description: "Inclusive upper bound (ISO-8601)." }),
};

export function buildOpenApiDocument() {
  const registry = new OpenAPIRegistry();

  registry.registerPath({
    method: "get",
    path: "/health",
    summary: "Liveness check",
    responses: { 200: json(z.object({ ok: z.literal(true) }), "Service is up") },
  });

  registry.registerPath({
    method: "post",
    path: "/capture",
    summary: "Record an indoor temperature/humidity reading",
    request: { body: { required: true, content: { "application/json": { schema: s.CaptureBody } } } },
    responses: { 201: json(s.Reading, "Saved reading"), 400: error("Invalid body"), 500: error("Server error") },
  });

  registry.registerPath({
    method: "post",
    path: "/start-fire",
    summary: "Record a fire event at the current server time",
    request: { body: { required: false, content: { "application/json": { schema: s.StartFireBody } } } },
    responses: { 201: json(s.FireStart, "Saved event"), 400: error("Invalid body"), 500: error("Server error") },
  });

  registry.registerPath({
    method: "get",
    path: "/data",
    summary: "Readings, fire events and outdoor readings, oldest first",
    description: "Readings are capped at the most recent 10,000 rows in range.",
    request: { query: z.object(timeRange) },
    responses: { 200: json(s.DataResponse, "Data in range"), 400: error("Invalid range"), 500: error("Server error") },
  });

  registry.registerPath({
    method: "get",
    path: "/heat-loss",
    summary: "Rolling heat-loss coefficient (UA) from wood-stove loads",
    description: "One window per hour, each ending at an hour boundary within [start, end]. Defaults: 48 h windows over the last 14 days.",
    request: {
      query: z.object({
        windowHours: z.coerce.number().int().min(4).max(720).optional().openapi({ default: 48 }),
        ...timeRange,
        steadyOnly: z.enum(["1", "true"]).optional().openapi({ description: "Keep only windows with steady indoor temperature." }),
      }),
    },
    responses: { 200: json(s.HeatLossResponse, "Windows"), 400: error("Invalid parameters"), 500: error("Server error") },
  });

  registry.registerPath({
    method: "get",
    path: "/wood-forecast",
    summary: "When the wood runs out",
    request: {
      query: z.object({
        cords: z.coerce.number().positive().optional().openapi({ description: "Cords purchased (default from server config)." }),
        targetF: z.coerce.number().positive().optional().openapi({ description: "Indoor target, degF." }),
        ua: z.coerce.number().positive().optional().openapi({ description: "Override the measured UA (kW per degC)." }),
      }),
    },
    responses: {
      200: json(s.WoodForecastResponse, "Forecast, or an explanation of why it is unavailable"),
      400: error("Invalid parameters"),
      500: error("Server error"),
      503: error("Server is missing OUTDOOR_LAT/OUTDOOR_LON"),
    },
  });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: "3.1.0",
    info: { title: "Temperature Monitor API", version: "1.0.0" },
  });
}

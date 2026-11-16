import { config } from "./config/config"; // first: loads and validates all configuration
import express, { NextFunction, Request, Response } from "express";
import { type AnyPgColumn, and, asc, connectDb, desc, fireStarts, getDb, gte, lte, outdoorReadings, readings, runMigrations } from "@temperature-monitor/db";
import { startOutdoorPoller } from "./outdoor/outdoor";
import { heatLossHandler } from "./heatLoss/heatLoss";
import * as OpenApiValidator from "express-openapi-validator";
import type { CaptureBody, GetDataParams, StartFireBody } from "@temperature-monitor/openapi";
import { parseTimeRange, withErrorHandling } from "./http/requestParsing";
import { woodForecastHandler } from "./woodForecast/woodForecast";

const app = express();
app.use(express.json());

// Allow the static web app (served from a different origin) to call this API.
app.use((req: Request, res: Response, next) => {
  res.setHeader("Access-Control-Allow-Origin", config.corsOrigin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }
  next();
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({ ok: true });
});

// GET /openapi.yaml — the API description (bundled from packages/openapi).
const openApiSpec = require.resolve("@temperature-monitor/openapi/openapi.yaml");
app.get("/openapi.yaml", (_req: Request, res: Response) => {
  res.type("application/yaml").sendFile(openApiSpec);
});

// Validate every request (params, query, body) against the spec; failures become 400s below.
app.use(OpenApiValidator.middleware({ apiSpec: openApiSpec, validateRequests: true, ignorePaths: /^\/openapi\.yaml$/ }));

// POST /capture  { tempC: number, humidityPct: number, timestamp?: ISO-8601 string }
// timestamp defaults to the current server time if omitted.
app.post("/capture", withErrorHandling("failed to save reading", async (req: Request, res: Response) => {
  const { tempC, humidityPct, timestamp } = req.body as CaptureBody;
  const [saved] = await getDb()
    .insert(readings)
    .values({ tempC, humidityPct, timestamp: timestamp ? new Date(timestamp) : undefined })
    .returning();
  res.status(201).json(saved);
}));

// POST /start-fire  { event?: "cold-start" | "stoke" } — records a fire event at the
// current server time. event defaults to "stoke".
app.post("/start-fire", withErrorHandling("failed to save fire start", async (req: Request, res: Response) => {
  const { event = "stoke" } = (req.body ?? {}) as StartFireBody;
  const [saved] = await getDb().insert(fireStarts).values({ event }).returning();
  res.status(201).json(saved);
}));

// GET /data?start=<ISO-8601>&end=<ISO-8601>
// Returns { readings, starts, outdoor }: readings, fire starts and outdoor readings with start <= timestamp <= end,
// oldest first. Both params are optional.
const MAX_ROWS = 10000;

app.get("/data", withErrorHandling("failed to query readings", async (req: Request, res: Response) => {
  const { start, end } = parseTimeRange(req.query as GetDataParams);

  const db = getDb();
  const inRange = (timestamp: AnyPgColumn) =>
    and(start && gte(timestamp, start), end && lte(timestamp, end));

  // Take the most recent MAX_ROWS in range, then return them oldest-first.
  const recent = await db
    .select()
    .from(readings)
    .where(inRange(readings.timestamp))
    .orderBy(desc(readings.timestamp))
    .limit(MAX_ROWS);
  const starts = await db
    .select()
    .from(fireStarts)
    .where(inRange(fireStarts.timestamp))
    .orderBy(asc(fireStarts.timestamp))
    .limit(MAX_ROWS);
  const outdoor = await db
    .select({ tempC: outdoorReadings.tempC, humidityPct: outdoorReadings.humidityPct, timestamp: outdoorReadings.timestamp })
    .from(outdoorReadings)
    .where(inRange(outdoorReadings.timestamp))
    .orderBy(asc(outdoorReadings.timestamp))
    .limit(MAX_ROWS);
  res.json({ readings: recent.reverse(), starts, outdoor });
}));

// GET /heat-loss — rolling UA (kW/degC) and kWh per degree-day from stove loads. See heatLoss.ts.
app.get("/heat-loss", heatLossHandler);

// GET /wood-forecast — when the wood runs out. See woodForecast.ts.
app.get("/wood-forecast", woodForecastHandler);

// express-openapi-validator errors carry an HTTP status (400 validation, 404 unknown route, ...).
app.use((err: { status?: number; message?: string }, _req: Request, res: Response, _next: NextFunction) => {
  const status = err.status ?? 500;
  if (status >= 500) console.error("Unhandled error:", err);
  res.status(status).json({ error: status >= 500 ? "internal server error" : err.message });
});

runMigrations(connectDb(config.databaseUrl))
  .then(() => {
    app.listen(config.port, () => console.log(`API listening on http://localhost:${config.port}`));
    startOutdoorPoller();
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });

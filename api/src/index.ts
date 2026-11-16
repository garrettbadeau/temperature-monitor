import { config } from "./config/config"; // first: loads and validates all configuration
import express, { NextFunction, Request, Response } from "express";
import { initDb, pool } from "./db/db";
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
  const { rows } = await pool.query(
    `INSERT INTO readings (temp_c, humidity_pct, timestamp)
     VALUES ($1, $2, $3)
     RETURNING id, temp_c AS "tempC", humidity_pct AS "humidityPct", timestamp`,
    [tempC, humidityPct, timestamp ? new Date(timestamp) : new Date()],
  );
  res.status(201).json(rows[0]);
}));

// POST /start-fire  { event?: "cold-start" | "stoke" } — records a fire event at the
// current server time. event defaults to "stoke".
app.post("/start-fire", withErrorHandling("failed to save fire start", async (req: Request, res: Response) => {
  const { event = "stoke" } = (req.body ?? {}) as StartFireBody;
  const { rows } = await pool.query(
    `INSERT INTO fire_starts (event) VALUES ($1) RETURNING id, event, timestamp`,
    [event],
  );
  res.status(201).json(rows[0]);
}));

// GET /data?start=<ISO-8601>&end=<ISO-8601>
// Returns { readings, starts, outdoor }: readings, fire starts and outdoor readings with start <= timestamp <= end,
// oldest first. Both params are optional.
const MAX_ROWS = 10000;

app.get("/data", withErrorHandling("failed to query readings", async (req: Request, res: Response) => {
  const { start, end } = parseTimeRange(req.query as GetDataParams);

  const conditions: string[] = [];
  const params: Date[] = [];
  if (start) {
    params.push(start);
    conditions.push(`timestamp >= $${params.length}`);
  }
  if (end) {
    params.push(end);
    conditions.push(`timestamp <= $${params.length}`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";

  // Take the most recent MAX_ROWS in range, then return them oldest-first.
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT id, temp_c AS "tempC", humidity_pct AS "humidityPct", timestamp
       FROM readings ${where}
       ORDER BY timestamp DESC
       LIMIT ${MAX_ROWS}
     ) recent
     ORDER BY timestamp ASC`,
    params,
  );
  const { rows: starts } = await pool.query(
    `SELECT id, event, timestamp FROM fire_starts ${where} ORDER BY timestamp ASC LIMIT ${MAX_ROWS}`,
    params,
  );
  const { rows: outdoor } = await pool.query(
    `SELECT temp_c AS "tempC", humidity_pct AS "humidityPct", timestamp
     FROM outdoor_readings ${where} ORDER BY timestamp ASC LIMIT ${MAX_ROWS}`,
    params,
  );
  res.json({ readings: rows, starts, outdoor });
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

initDb()
  .then(() => {
    app.listen(config.port, () => console.log(`API listening on http://localhost:${config.port}`));
    startOutdoorPoller();
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });

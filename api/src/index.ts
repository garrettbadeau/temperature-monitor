import { config } from "./config"; // first: loads and validates all configuration
import express, { Request, Response } from "express";
import { initDb, pool } from "./db";
import { startOutdoorPoller } from "./outdoor";
import { heatLossHandler } from "./heatLoss";
import { buildOpenApiDocument } from "./openapi";
import { parseBody, parseTimeRange, withErrorHandling } from "./requestParsing";
import { CaptureBody, StartFireBody } from "./schemas";
import { woodForecastHandler } from "./woodForecast";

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

// GET /openapi.json — machine-readable description of this API (built from schemas.ts).
const openApiDocument = buildOpenApiDocument();
app.get("/openapi.json", (_req: Request, res: Response) => {
  res.json(openApiDocument);
});

// POST /capture  { tempC: number, humidityPct: number, timestamp?: ISO-8601 string }
// timestamp defaults to the current server time if omitted.
app.post("/capture", withErrorHandling("failed to save reading", async (req: Request, res: Response) => {
  const { tempC, humidityPct, timestamp } = parseBody(CaptureBody, req.body);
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
  const { event } = parseBody(StartFireBody, req.body);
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
  const { start, end } = parseTimeRange(req.query);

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

initDb()
  .then(() => {
    app.listen(config.port, () => console.log(`API listening on http://localhost:${config.port}`));
    startOutdoorPoller();
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });

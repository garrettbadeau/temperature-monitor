import "./env"; // must be first: loads the root .env
import express, { Request, Response } from "express";
import { initDb, pool } from "./db";
import { startOutdoorPoller } from "./outdoor";
import { heatLossHandler, woodConfig } from "./heatLoss";
import { woodForecastHandler } from "./woodForecast";

const app = express();
app.use(express.json());

// Allow the static web app (served from a different origin) to call this API.
const ALLOWED_ORIGIN = process.env.CORS_ORIGIN ?? "*";
app.use((req: Request, res: Response, next) => {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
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

// POST /capture  { tempC: number, humidityPct: number, timestamp?: ISO-8601 string }
// timestamp defaults to the current server time if omitted.
app.post("/capture", async (req: Request, res: Response) => {
  const { tempC, humidityPct, timestamp } = req.body ?? {};

  if (typeof tempC !== "number" || !Number.isFinite(tempC)) {
    res.status(400).json({ error: "tempC must be a number" });
    return;
  }
  if (
    typeof humidityPct !== "number" ||
    !Number.isFinite(humidityPct) ||
    humidityPct < 0 ||
    humidityPct > 100
  ) {
    res.status(400).json({ error: "humidityPct must be a number between 0 and 100" });
    return;
  }

  let ts = new Date();
  if (timestamp !== undefined) {
    const parsed = typeof timestamp === "string" ? new Date(timestamp) : new Date(NaN);
    if (Number.isNaN(parsed.getTime())) {
      res.status(400).json({ error: "timestamp must be an ISO-8601 date string" });
      return;
    }
    ts = parsed;
  }

  try {
    const { rows } = await pool.query(
      `INSERT INTO readings (temp_c, humidity_pct, timestamp)
       VALUES ($1, $2, $3)
       RETURNING id, temp_c AS "tempC", humidity_pct AS "humidityPct", timestamp`,
      [tempC, humidityPct, ts],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("Failed to save reading:", err);
    res.status(500).json({ error: "failed to save reading" });
  }
});

// POST /start-fire  { event?: "cold-start" | "stoke" } — records a fire event at the
// current server time. event defaults to "stoke".
const FIRE_EVENTS = ["cold-start", "stoke"];

app.post("/start-fire", async (req: Request, res: Response) => {
  const event = req.body?.event ?? "stoke";
  if (typeof event !== "string" || !FIRE_EVENTS.includes(event)) {
    res.status(400).json({ error: `event must be one of: ${FIRE_EVENTS.join(", ")}` });
    return;
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO fire_starts (event) VALUES ($1) RETURNING id, event, timestamp`,
      [event],
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    console.error("Failed to save fire start:", err);
    res.status(500).json({ error: "failed to save fire start" });
  }
});

// GET /data?start=<ISO-8601>&end=<ISO-8601>
// Returns { readings, starts, outdoor }: readings, fire starts and outdoor readings with start <= timestamp <= end,
// oldest first. Both params are optional.
const MAX_ROWS = 10000;

function parseDateParam(value: unknown): Date | null | undefined {
  if (value === undefined || value === "") return undefined; // not provided
  if (typeof value !== "string") return null; // invalid
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

app.get("/data", async (req: Request, res: Response) => {
  const start = parseDateParam(req.query.start);
  const end = parseDateParam(req.query.end);

  if (start === null) {
    res.status(400).json({ error: "start must be an ISO-8601 date string" });
    return;
  }
  if (end === null) {
    res.status(400).json({ error: "end must be an ISO-8601 date string" });
    return;
  }
  if (start && end && start > end) {
    res.status(400).json({ error: "start must be before end" });
    return;
  }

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

  try {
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
  } catch (err) {
    console.error("Failed to query readings:", err);
    res.status(500).json({ error: "failed to query readings" });
  }
});

// GET /heat-loss — rolling UA (kW/degC) and kWh per degree-day from stove loads. See heatLoss.ts.
app.get("/heat-loss", heatLossHandler);

// GET /wood-forecast — when the wood runs out. See woodForecast.ts.
app.get("/wood-forecast", woodForecastHandler);

const port = Number(process.env.API_PORT ?? 3500);

initDb()
  .then(() => {
    woodConfig(); // fail fast on bad WOOD_* / STOVE_EFFICIENCY values
    app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
    startOutdoorPoller();
  })
  .catch((err) => {
    console.error("Failed to initialize database:", err);
    process.exit(1);
  });

import { Pool } from "pg";
import { config } from "../config/config";

export const pool = new Pool({ connectionString: config.databaseUrl });

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS readings (
      id           BIGSERIAL PRIMARY KEY,
      temp_c       DOUBLE PRECISION NOT NULL,
      humidity_pct DOUBLE PRECISION NOT NULL,
      timestamp    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fire_starts (
      id        BIGSERIAL PRIMARY KEY,
      timestamp TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS outdoor_readings (
      id           BIGSERIAL PRIMARY KEY,
      temp_c       DOUBLE PRECISION NOT NULL,
      humidity_pct DOUBLE PRECISION NOT NULL,
      timestamp    TIMESTAMPTZ NOT NULL UNIQUE
    )
  `);
  // Hourly outdoor temperature (Open-Meteo), keyed by the start of the hour (UTC).
  await pool.query(`
    CREATE TABLE IF NOT EXISTS outdoor_hourly (
      hour   TIMESTAMPTZ PRIMARY KEY,
      temp_c DOUBLE PRECISION NOT NULL
    )
  `);
  // Event kind for each fire start. Rows from before this column existed were
  // single button presses, so they become 'stoke'.
  await pool.query(`
    DO $$ BEGIN
      CREATE TYPE fire_event AS ENUM ('cold-start', 'stoke');
    EXCEPTION WHEN duplicate_object THEN NULL;
    END $$
  `);
  await pool.query(`
    ALTER TABLE fire_starts ADD COLUMN IF NOT EXISTS event fire_event NOT NULL DEFAULT 'stoke'
  `);
}

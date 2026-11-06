import "./env";
import { Pool } from "pg";

// Build the connection from POSTGRES_* (host/port default to the Docker-published
// localhost:5435 for running the API outside Docker). The password is URL-encoded.
function connectionString(): string {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;

  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = process.env;
  if (!POSTGRES_USER || !POSTGRES_PASSWORD || !POSTGRES_DB) {
    throw new Error("POSTGRES_USER, POSTGRES_PASSWORD and POSTGRES_DB must be set (see .env.example)");
  }
  const host = process.env.POSTGRES_HOST ?? "localhost";
  const port = process.env.POSTGRES_PORT ?? "5435";
  return `postgres://${encodeURIComponent(POSTGRES_USER)}:${encodeURIComponent(POSTGRES_PASSWORD)}@${host}:${port}/${POSTGRES_DB}`;
}

export const pool = new Pool({ connectionString: connectionString() });

export async function initDb(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS readings (
      id           BIGSERIAL PRIMARY KEY,
      temp_c       DOUBLE PRECISION NOT NULL,
      humidity_pct DOUBLE PRECISION NOT NULL,
      timestamp    TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
}

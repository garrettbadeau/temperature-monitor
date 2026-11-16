// All environment configuration, parsed and validated once at startup.
// Importing this module throws if any value is invalid, so the API fails fast.
import "./env"; // loads the root .env before anything is read

export type Config = {
  port: number; // port the API listens on (inside Docker this is always the internal 3500)
  corsOrigin: string;
  databaseUrl: string;
  /** null when OUTDOOR_LAT / OUTDOOR_LON are unset: outdoor polling and forecasting are disabled. */
  outdoor: { lat: number; lon: number } | null;
  wood: {
    kgPerLoad: number;
    kwhPerKg: number; // fuel energy, HHV basis
    efficiency: number; // stove efficiency on the same basis, (0, 1]
    kgPerCord: number;
    purchasedCords: number;
  };
  steadyToleranceC: number;
  targetIndoorF: number;
};

type Env = Record<string, string | undefined>;

const isBlank = (v: string | undefined): v is undefined => v === undefined || v.trim() === "";

// An unset or blank variable falls back to the default.
function positiveNumber(env: Env, name: string, fallback: number): number {
  const raw = env[name];
  if (isBlank(raw)) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${name} must be a positive number`);
  return n;
}

function coordinate(env: Env, name: string, limit: number): number | undefined {
  const raw = env[name];
  if (isBlank(raw)) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || Math.abs(n) > limit) throw new Error(`${name} must be a number between -${limit} and ${limit}`);
  return n;
}

// POSTGRES_* host/port default to the Docker-published localhost:5435 for running the API
// outside Docker. The password is URL-encoded.
function databaseUrl(env: Env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  const { POSTGRES_USER, POSTGRES_PASSWORD, POSTGRES_DB } = env;
  if (!POSTGRES_USER || !POSTGRES_PASSWORD || !POSTGRES_DB) {
    throw new Error("POSTGRES_USER, POSTGRES_PASSWORD and POSTGRES_DB must be set (see .env.example)");
  }
  const host = env.POSTGRES_HOST ?? "localhost";
  const port = env.POSTGRES_PORT ?? "5435";
  return `postgres://${encodeURIComponent(POSTGRES_USER)}:${encodeURIComponent(POSTGRES_PASSWORD)}@${host}:${port}/${POSTGRES_DB}`;
}

export function loadConfig(env: Env = process.env): Config {
  const lat = coordinate(env, "OUTDOOR_LAT", 90);
  const lon = coordinate(env, "OUTDOOR_LON", 180);
  if ((lat === undefined) !== (lon === undefined)) {
    throw new Error("OUTDOOR_LAT and OUTDOOR_LON must be set together");
  }

  const efficiency = positiveNumber(env, "STOVE_EFFICIENCY", 0.72);
  if (efficiency > 1) throw new Error("STOVE_EFFICIENCY must be between 0 and 1");

  return {
    port: positiveNumber(env, "API_PORT", 3500),
    corsOrigin: env.CORS_ORIGIN ?? "*",
    databaseUrl: databaseUrl(env),
    outdoor: lat !== undefined && lon !== undefined ? { lat, lon } : null,
    wood: {
      kgPerLoad: positiveNumber(env, "WOOD_KG_PER_LOAD", 9),
      kwhPerKg: positiveNumber(env, "WOOD_KWH_PER_KG", 4.7),
      efficiency,
      kgPerCord: positiveNumber(env, "WOOD_KG_PER_CORD", 1400),
      purchasedCords: positiveNumber(env, "WOOD_PURCHASED_CORDS", 5),
    },
    steadyToleranceC: positiveNumber(env, "STEADY_TOLERANCE_C", 1),
    targetIndoorF: positiveNumber(env, "TARGET_INDOOR_F", 70),
  };
}

export const config: Config = loadConfig();

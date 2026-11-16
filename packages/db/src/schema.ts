// Table definitions. Migrations in ../drizzle are generated from this file (`npm run generate`).
import { bigserial, doublePrecision, pgEnum, pgTable, timestamp } from "drizzle-orm/pg-core";

export const FIRE_EVENTS = ["cold-start", "stoke"] as const;
export const fireEvent = pgEnum("fire_event", FIRE_EVENTS);

// Indoor readings posted by the device.
export const readings = pgTable("readings", {
  id: bigserial({ mode: "number" }).primaryKey(),
  tempC: doublePrecision("temp_c").notNull(),
  humidityPct: doublePrecision("humidity_pct").notNull(),
  timestamp: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

// Stove events. Rows from before `event` existed were single button presses, hence 'stoke'.
export const fireStarts = pgTable("fire_starts", {
  id: bigserial({ mode: "number" }).primaryKey(),
  timestamp: timestamp({ withTimezone: true, mode: "date" }).notNull().defaultNow(),
  event: fireEvent().notNull().default("stoke"),
});

// Current outdoor conditions (Open-Meteo), one row per observation.
export const outdoorReadings = pgTable("outdoor_readings", {
  id: bigserial({ mode: "number" }).primaryKey(),
  tempC: doublePrecision("temp_c").notNull(),
  humidityPct: doublePrecision("humidity_pct").notNull(),
  timestamp: timestamp({ withTimezone: true, mode: "date" }).notNull().unique(),
});

// Hourly outdoor temperature (Open-Meteo), keyed by the start of the hour (UTC).
export const outdoorHourly = pgTable("outdoor_hourly", {
  hour: timestamp({ withTimezone: true, mode: "date" }).primaryKey(),
  tempC: doublePrecision("temp_c").notNull(),
});

// Validation of Open-Meteo JSON at the boundary, so the rest of the API only sees typed data.
// Requests use timezone=GMT, so timestamps like "2026-11-08T14:30" are UTC.
import { z } from "zod";

export type CurrentConditions = { observedAt: Date; tempC: number; humidityPct: number };
export type HourlyTemperatures = { hours: Date[]; tempsC: number[] };

// "2026-11-08T14:30" (no zone) -> Date, treating it as UTC.
const utcTimestamp = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  .transform((s) => new Date(`${s}Z`))
  .refine((d) => !Number.isNaN(d.getTime()), "invalid timestamp");

const currentSchema = z.object({
  current: z.object({
    time: utcTimestamp,
    temperature_2m: z.number(),
    relative_humidity_2m: z.number(),
  }),
});

// Missing hours come back as null.
const hourlySchema = z
  .object({
    hourly: z.object({
      time: z.array(z.string()),
      temperature_2m: z.array(z.number().nullable()),
    }),
  })
  .refine((b) => b.hourly.time.length === b.hourly.temperature_2m.length, "time and temperature_2m differ in length");

export function parseCurrentConditions(body: unknown): CurrentConditions {
  const { current } = currentSchema.parse(body);
  return { observedAt: current.time, tempC: current.temperature_2m, humidityPct: current.relative_humidity_2m };
}

/** Hours at or before `now` with a numeric temperature; forecast and missing hours are skipped. */
export function parseHourlyTemperatures(body: unknown, now: number): HourlyTemperatures {
  const { time, temperature_2m } = hourlySchema.parse(body).hourly;
  const hours: Date[] = [];
  const tempsC: number[] = [];
  time.forEach((t, i) => {
    const hour = new Date(`${t}:00Z`);
    const temp = temperature_2m[i];
    if (!Number.isNaN(hour.getTime()) && hour.getTime() <= now && temp !== null) {
      hours.push(hour);
      tempsC.push(temp);
    }
  });
  return { hours, tempsC };
}

// Validation of Open-Meteo JSON at the boundary, so the rest of the API only sees typed data.
// Requests use timezone=GMT, so timestamps like "2026-11-08T14:30" are UTC.

export type CurrentConditions = { observedAt: Date; tempC: number; humidityPct: number };
export type HourlyTemperatures = { hours: Date[]; tempsC: number[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function parseCurrentConditions(body: unknown): CurrentConditions {
  const current = isRecord(body) ? body.current : undefined;
  if (!isRecord(current)) throw new Error("unexpected response shape");
  const { time, temperature_2m: tempC, relative_humidity_2m: humidityPct } = current;
  const observedAt = new Date(`${time}Z`);
  if (Number.isNaN(observedAt.getTime()) || typeof tempC !== "number" || typeof humidityPct !== "number") {
    throw new Error("unexpected response shape");
  }
  return { observedAt, tempC, humidityPct };
}

/** Hours at or before `now` with a numeric temperature; forecast and missing hours are skipped. */
export function parseHourlyTemperatures(body: unknown, now: number): HourlyTemperatures {
  const hourly = isRecord(body) ? body.hourly : undefined;
  const times = isRecord(hourly) ? hourly.time : undefined;
  const temps = isRecord(hourly) ? hourly.temperature_2m : undefined;
  if (!Array.isArray(times) || !Array.isArray(temps) || times.length !== temps.length) {
    throw new Error("unexpected response shape");
  }
  const hours: Date[] = [];
  const tempsC: number[] = [];
  times.forEach((time, i) => {
    const hour = new Date(`${time}:00Z`);
    const temp = temps[i];
    if (!Number.isNaN(hour.getTime()) && hour.getTime() <= now && typeof temp === "number") {
      hours.push(hour);
      tempsC.push(temp);
    }
  });
  return { hours, tempsC };
}

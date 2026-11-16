// Database reads shared by the heat-loss and wood-forecast endpoints. All hours are epoch
// hours; every range is [fromHour, toHour): first hour included, last excluded.
import { type AnyPgColumn, and, fireStarts, getDb, gte, lt, outdoorHourly, readings, sql } from "@temperature-monitor/db";
import { dateOfEpochHour } from "../time/time";

export type HourlySeries = Map<number, number>; // epoch hour -> degC

const epochHourOf = (column: AnyPgColumn) =>
  sql<number>`floor(extract(epoch from ${column}) / 3600)::bigint`.mapWith(Number);

const toSeries = (rows: { h: number; t: number }[]): HourlySeries => new Map(rows.map((r) => [r.h, r.t]));

export async function loadOutdoorHourly(fromHour: number, toHour: number): Promise<HourlySeries> {
  const rows = await getDb()
    .select({ h: epochHourOf(outdoorHourly.hour), t: outdoorHourly.tempC })
    .from(outdoorHourly)
    .where(and(gte(outdoorHourly.hour, dateOfEpochHour(fromHour)), lt(outdoorHourly.hour, dateOfEpochHour(toHour))));
  return toSeries(rows);
}

export type HeatLossData = {
  indoor: HourlySeries; // mean indoor degC per hour
  outdoor: HourlySeries;
  loadHours: number[]; // epoch hour of each fire event
};

export async function loadHeatLossInputs(fromHour: number, toHour: number): Promise<HeatLossData> {
  const db = getDb();
  const from = dateOfEpochHour(fromHour);
  const to = dateOfEpochHour(toHour);
  const [indoorRows, outdoor, startRows] = await Promise.all([
    db
      .select({ h: epochHourOf(readings.timestamp), t: sql<number>`avg(${readings.tempC})`.mapWith(Number) })
      .from(readings)
      .where(and(gte(readings.timestamp, from), lt(readings.timestamp, to)))
      .groupBy(sql`1`),
    loadOutdoorHourly(fromHour, toHour),
    db
      .select({ h: epochHourOf(fireStarts.timestamp) })
      .from(fireStarts)
      .where(and(gte(fireStarts.timestamp, from), lt(fireStarts.timestamp, to))),
  ]);
  return { indoor: toSeries(indoorRows), outdoor, loadHours: startRows.map((r) => r.h) };
}

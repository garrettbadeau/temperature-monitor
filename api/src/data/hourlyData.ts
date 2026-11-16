// Database reads shared by the heat-loss and wood-forecast endpoints. All hours are epoch
// hours; every range is [fromHour, toHour): first hour included, last excluded.
import { pool } from "../db/db";
import { dateOfEpochHour } from "../time/time";

export type HourlySeries = Map<number, number>; // epoch hour -> degC

type HourRow = { h: string; t: string | number };
const toSeries = (rows: HourRow[]): HourlySeries => new Map(rows.map((r) => [Number(r.h), Number(r.t)]));

export async function loadOutdoorHourly(fromHour: number, toHour: number): Promise<HourlySeries> {
  const { rows } = await pool.query(
    `SELECT floor(extract(epoch FROM hour) / 3600)::bigint AS h, temp_c AS t
     FROM outdoor_hourly WHERE hour >= $1 AND hour < $2`,
    [dateOfEpochHour(fromHour), dateOfEpochHour(toHour)],
  );
  return toSeries(rows);
}

export type HeatLossData = {
  indoor: HourlySeries; // mean indoor degC per hour
  outdoor: HourlySeries;
  loadHours: number[]; // epoch hour of each fire event
};

export async function loadHeatLossInputs(fromHour: number, toHour: number): Promise<HeatLossData> {
  const from = dateOfEpochHour(fromHour);
  const to = dateOfEpochHour(toHour);
  const [indoorRes, outdoor, startsRes] = await Promise.all([
    pool.query(
      `SELECT floor(extract(epoch FROM timestamp) / 3600)::bigint AS h, avg(temp_c) AS t
       FROM readings WHERE timestamp >= $1 AND timestamp < $2 GROUP BY 1`,
      [from, to],
    ),
    loadOutdoorHourly(fromHour, toHour),
    pool.query(
      `SELECT floor(extract(epoch FROM timestamp) / 3600)::bigint AS h
       FROM fire_starts WHERE timestamp >= $1 AND timestamp < $2`,
      [from, to],
    ),
  ]);
  return {
    indoor: toSeries(indoorRes.rows),
    outdoor,
    loadHours: startsRes.rows.map((r: { h: string }) => Number(r.h)),
  };
}

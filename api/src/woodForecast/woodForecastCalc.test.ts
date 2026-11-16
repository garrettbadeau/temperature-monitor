import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cumulativeDegreeHours,
  dailyRemainingCords,
  runOutHour,
  seasonEndHour,
  shiftBackOneYear,
} from "./woodForecastCalc";

const HOUR_MS = 3600_000;
const epochHour = (iso: string) => Date.parse(iso) / HOUR_MS;

test("shiftBackOneYear maps to the same calendar hour a year earlier", () => {
  assert.equal(shiftBackOneYear(epochHour("2026-11-16T05:00:00Z")), epochHour("2025-11-16T05:00:00Z"));
});

test("shiftBackOneYear handles Feb 29 by rolling to Mar 1", () => {
  assert.equal(shiftBackOneYear(epochHour("2024-02-29T00:00:00Z")), epochHour("2023-03-01T00:00:00Z"));
});

test("cumulativeDegreeHours accumulates max(0, target - temp)", () => {
  const start = epochHour("2026-01-01T00:00:00Z");
  const hist = new Map<number, number>();
  [0, 5, 25].forEach((t, i) => hist.set(shiftBackOneYear(start + i), t));
  const { cum, missingHours } = cumulativeDegreeHours(start, start + 3, 20, hist);
  assert.deepEqual([...cum], [20, 35, 35]);
  assert.equal(missingHours, 0);
});

test("missing hours reuse the previous temperature and are counted", () => {
  const start = epochHour("2026-01-01T00:00:00Z");
  const hist = new Map([[shiftBackOneYear(start), 10]]);
  const { cum, missingHours } = cumulativeDegreeHours(start, start + 3, 20, hist);
  assert.deepEqual([...cum], [10, 20, 30]);
  assert.equal(missingHours, 2);
});

test("missing hours before any data add nothing", () => {
  const start = epochHour("2026-01-01T00:00:00Z");
  const { cum, missingHours } = cumulativeDegreeHours(start, start + 2, 20, new Map());
  assert.deepEqual([...cum], [0, 0]);
  assert.equal(missingHours, 2);
});

test("empty or inverted range yields an empty series", () => {
  assert.equal(cumulativeDegreeHours(10, 5, 20, new Map()).cum.length, 0);
});

test("runOutHour interpolates within the hour where supply is exhausted", () => {
  const cum = Float64Array.from([10, 20, 30, 40]); // 10 degree-hours per hour
  // UA 2 kW/degC, 50 kWh needed -> 25 degree-hours -> halfway through hour index 2
  assert.equal(runOutHour(cum, 1000, 50, 2), 1002.5);
});

test("runOutHour is null when the supply outlasts the period", () => {
  assert.equal(runOutHour(Float64Array.from([10, 20]), 0, 1000, 1), null);
  assert.equal(runOutHour(new Float64Array(0), 0, 1, 1), null);
});

test("runOutHour is the start when nothing is left", () => {
  assert.equal(runOutHour(Float64Array.from([10]), 500, 0, 1), 500);
});

test("dailyRemainingCords depletes wood, floors at zero, and includes a partial last day", () => {
  const cum = new Float64Array(30).map((_, i) => (i + 1) * 10); // 10 dh per hour
  const pts = dailyRemainingCords(cum, 0, 1, 300, 100); // 1 kW/degC, 300 kWh, 100 kWh/cord
  assert.equal(pts.length, 3); // start, hour 24, hour 30
  assert.equal(pts[0].remainingCords, 3);
  assert.equal(pts[1].remainingCords, 0.6); // used 240 kWh
  assert.equal(pts[2].remainingCords, 0); // used 300 kWh
  const over = dailyRemainingCords(cum, 0, 2, 300, 100);
  assert.equal(over[2].remainingCords, 0); // never negative
});

test("seasonEndHour is the next June 1 UTC", () => {
  assert.equal(seasonEndHour(new Date("2026-11-16T00:00:00Z")), epochHour("2027-06-01T00:00:00Z"));
  assert.equal(seasonEndHour(new Date("2026-03-01T00:00:00Z")), epochHour("2026-06-01T00:00:00Z"));
  assert.equal(seasonEndHour(new Date("2026-06-01T00:00:00Z")), epochHour("2027-06-01T00:00:00Z"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { computeHeatLoss, HeatLossInput } from "./heatLossCalc";

const WOOD = { kgPerLoad: 10, kwhPerKg: 5, efficiency: 0.5 }; // 25 kWh delivered per load

function hourly(from: number, to: number, value: number | ((h: number) => number)): Map<number, number> {
  const m = new Map<number, number>();
  for (let h = from; h < to; h++) m.set(h, typeof value === "function" ? value(h) : value);
  return m;
}

function input(overrides: Partial<HeatLossInput> = {}): HeatLossInput {
  return {
    windowHours: 10,
    firstEndHour: 110,
    lastEndHour: 110,
    indoor: hourly(100, 110, 20),
    outdoor: hourly(100, 110, 0),
    loadHours: [],
    wood: WOOD,
    steadyTolC: 1,
    minCoverage: 0.8,
    ...overrides,
  };
}

test("UA is delivered wood kWh divided by degree-hours", () => {
  const [w] = computeHeatLoss(input({ loadHours: [101, 105, 108, 109] }));
  assert.equal(w.loads, 4);
  assert.equal(w.woodKwh, 100);
  assert.equal(w.degreeHours, 200); // 10 h x 20 degC
  assert.equal(w.ua, 0.5);
  assert.equal(w.kwhPerDegreeDay, 12);
  assert.equal(w.coverage, 1);
});

test("window start is inclusive and end is exclusive for loads", () => {
  const [w] = computeHeatLoss(input({ loadHours: [99, 100, 109, 110] }));
  assert.equal(w.loads, 2); // 100 and 109
});

test("hours with indoor below outdoor add no degree-hours", () => {
  const [w] = computeHeatLoss(input({ indoor: hourly(100, 110, 5), outdoor: hourly(100, 110, 10) }));
  assert.equal(w.degreeHours, 0);
  assert.equal(w.ua, null);
});

test("missing hours reduce coverage and are skipped", () => {
  const indoor = hourly(100, 110, 20);
  indoor.delete(103);
  const [w] = computeHeatLoss(input({ indoor }));
  assert.equal(w.coverage, 0.9);
  assert.equal(w.degreeHours, 180);
});

test("UA is null when coverage is below the threshold", () => {
  const outdoor = hourly(100, 110, 0);
  for (const h of [100, 101, 102]) outdoor.delete(h);
  const [w] = computeHeatLoss(input({ outdoor, loadHours: [105] }));
  assert.equal(w.coverage, 0.7);
  assert.equal(w.ua, null);
  assert.equal(w.loadsPer100DegreeHours, null);
});

test("coverage exactly at the threshold is accepted", () => {
  const outdoor = hourly(100, 110, 0);
  outdoor.delete(100);
  outdoor.delete(101);
  const [w] = computeHeatLoss(input({ outdoor, loadHours: [105] }));
  assert.equal(w.coverage, 0.8);
  assert.notEqual(w.ua, null);
});

test("steady flag reflects indoor change across the window edges", () => {
  const rising = computeHeatLoss(input({ indoor: hourly(100, 110, (h) => 20 + (h - 100)) }))[0];
  assert.equal(rising.steady, false);
  assert.ok(rising.indoorDeltaC! > 1);
  const flat = computeHeatLoss(input())[0];
  assert.equal(flat.indoorDeltaC, 0);
  assert.equal(flat.steady, true);
});

test("indoorDeltaC is null with no indoor data; one window per end hour", () => {
  const out = computeHeatLoss(input({ indoor: new Map(), firstEndHour: 108, lastEndHour: 110 }));
  assert.equal(out.length, 3);
  assert.equal(out[0].indoorDeltaC, null);
  assert.equal(out[0].steady, false);
});

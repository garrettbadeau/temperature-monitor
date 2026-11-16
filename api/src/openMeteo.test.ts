import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCurrentConditions, parseHourlyTemperatures } from "./openMeteo";

test("parseCurrentConditions reads UTC time and values", () => {
  const r = parseCurrentConditions({ current: { time: "2026-11-08T14:30", temperature_2m: 3.5, relative_humidity_2m: 80 } });
  assert.equal(r.observedAt.toISOString(), "2026-11-08T14:30:00.000Z");
  assert.equal(r.tempC, 3.5);
});

test("parseCurrentConditions rejects malformed bodies", () => {
  assert.throws(() => parseCurrentConditions(null));
  assert.throws(() => parseCurrentConditions({ current: { time: "x", temperature_2m: 1, relative_humidity_2m: 1 } }));
  assert.throws(() => parseCurrentConditions({ current: { time: "2026-11-08T14:30", temperature_2m: "1", relative_humidity_2m: 1 } }));
});

test("parseHourlyTemperatures skips future hours and null temperatures", () => {
  const now = Date.parse("2026-11-08T12:30:00Z");
  const body = { hourly: { time: ["2026-11-08T10:00", "2026-11-08T11:00", "2026-11-08T12:00", "2026-11-08T13:00"], temperature_2m: [1, null, 3, 4] } };
  const r = parseHourlyTemperatures(body, now);
  assert.deepEqual(r.tempsC, [1, 3]);
  assert.equal(r.hours[1].toISOString(), "2026-11-08T12:00:00.000Z");
});

test("parseHourlyTemperatures rejects mismatched arrays", () => {
  assert.throws(() => parseHourlyTemperatures({ hourly: { time: ["a"], temperature_2m: [] } }, 0));
  assert.throws(() => parseHourlyTemperatures({}, 0));
});

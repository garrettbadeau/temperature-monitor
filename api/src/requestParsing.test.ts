import { test } from "node:test";
import assert from "node:assert/strict";
import { optionalDate, optionalInteger, optionalPositiveNumber, parseTimeRange, ValidationError } from "./requestParsing";

test("optionalDate: missing is undefined, bad input throws ValidationError", () => {
  assert.equal(optionalDate(undefined, "start"), undefined);
  assert.equal(optionalDate("", "start"), undefined);
  assert.equal(optionalDate("2026-01-02T03:04:05Z", "start")?.toISOString(), "2026-01-02T03:04:05.000Z");
  assert.throws(() => optionalDate("nope", "start"), ValidationError);
  assert.throws(() => optionalDate(["a"], "start"), ValidationError);
});

test("optionalPositiveNumber rejects zero, negatives and NaN", () => {
  assert.equal(optionalPositiveNumber("2.5", "x"), 2.5);
  assert.equal(optionalPositiveNumber(undefined, "x"), undefined);
  for (const bad of ["0", "-1", "abc"]) assert.throws(() => optionalPositiveNumber(bad, "x"), ValidationError);
});

test("optionalInteger enforces bounds", () => {
  assert.equal(optionalInteger("48", "w", 4, 720), 48);
  assert.throws(() => optionalInteger("3", "w", 4, 720), ValidationError);
  assert.throws(() => optionalInteger("4.5", "w", 4, 720), ValidationError);
});

test("parseTimeRange requires start <= end", () => {
  assert.throws(
    () => parseTimeRange({ start: "2026-02-01T00:00:00Z", end: "2026-01-01T00:00:00Z" }),
    /start must be before end/,
  );
  assert.deepEqual(parseTimeRange({}), { start: undefined, end: undefined });
});

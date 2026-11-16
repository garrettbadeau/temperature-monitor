import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTimeRange, ValidationError } from "./requestParsing";

test("parseTimeRange converts ISO strings to Dates", () => {
  const { start, end } = parseTimeRange({ start: "2026-01-01T00:00:00Z", end: "2026-01-02T00:00:00Z" });
  assert.equal(start?.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(end?.toISOString(), "2026-01-02T00:00:00.000Z");
});

test("parseTimeRange allows either bound to be missing", () => {
  assert.deepEqual(parseTimeRange({}), { start: undefined, end: undefined });
});

test("parseTimeRange requires start <= end", () => {
  assert.throws(
    () => parseTimeRange({ start: "2026-02-01T00:00:00Z", end: "2026-01-01T00:00:00Z" }),
    ValidationError,
  );
});

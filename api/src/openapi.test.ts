import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "fs";
import path from "path";
import { buildOpenApiDocument } from "./openapi";

test("document describes every route", () => {
  const doc = buildOpenApiDocument();
  assert.deepEqual(Object.keys(doc.paths ?? {}).sort(), ["/capture", "/data", "/health", "/heat-loss", "/start-fire", "/wood-forecast"]);
});

test("committed openapi.json is up to date (run `npm run openapi`)", () => {
  const committed = JSON.parse(readFileSync(path.resolve(__dirname, "../../openapi.json"), "utf8"));
  assert.deepEqual(committed, JSON.parse(JSON.stringify(buildOpenApiDocument())));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "./loadConfig";

const DB = { POSTGRES_USER: "u", POSTGRES_PASSWORD: "p@ss", POSTGRES_DB: "d" };

test("defaults apply for unset and blank values", () => {
  const c = loadConfig({ ...DB, WOOD_KG_PER_LOAD: "  ", API_PORT: "" });
  assert.equal(c.wood.kgPerLoad, 9);
  assert.equal(c.port, 3500);
  assert.equal(c.outdoor, null);
  assert.equal(c.databaseUrl, "postgres://u:p%40ss@localhost:5435/d");
});

test("rejects non-positive numbers and efficiency above 1", () => {
  assert.throws(() => loadConfig({ ...DB, WOOD_KG_PER_CORD: "-1" }), /WOOD_KG_PER_CORD/);
  assert.throws(() => loadConfig({ ...DB, STOVE_EFFICIENCY: "1.5" }), /between 0 and 1/);
});

test("outdoor coordinates are validated and must come as a pair", () => {
  assert.deepEqual(loadConfig({ ...DB, OUTDOOR_LAT: "44", OUTDOOR_LON: "-72" }).outdoor, { lat: 44, lon: -72 });
  assert.throws(() => loadConfig({ ...DB, OUTDOOR_LAT: "44" }), /together/);
  assert.throws(() => loadConfig({ ...DB, OUTDOOR_LAT: "99", OUTDOOR_LON: "0" }), /OUTDOOR_LAT/);
});

test("requires database settings", () => {
  assert.throws(() => loadConfig({}), /POSTGRES_USER/);
});

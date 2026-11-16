// Generates TypeScript types (and a fetch client) from the bundled spec into dist/.
module.exports = {
  temperatureMonitor: {
    input: { target: "./dist/openapi.yaml" },
    output: {
      client: "fetch",
      mode: "single",
      schemas: "./dist",
      target: "./dist/client.ts",
    },
  },
};

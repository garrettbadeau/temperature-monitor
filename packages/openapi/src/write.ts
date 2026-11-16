// `npm run openapi`: write the OpenAPI document to packages/openapi/openapi.json.
import { writeFileSync } from "fs";
import path from "path";
import { buildOpenApiDocument } from "./document";

const target = path.resolve(__dirname, "../openapi.json");
writeFileSync(target, JSON.stringify(buildOpenApiDocument(), null, 2) + "\n");
console.log(`wrote ${target}`);

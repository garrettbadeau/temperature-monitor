// `npm run openapi`: write the OpenAPI document to ../openapi.json.
import { writeFileSync } from "fs";
import path from "path";
import { buildOpenApiDocument } from "./openapi";

const target = path.resolve(__dirname, "../../openapi.json");
writeFileSync(target, JSON.stringify(buildOpenApiDocument(), null, 2) + "\n");
console.log(`wrote ${target}`);

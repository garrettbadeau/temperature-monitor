// Load the project-wide .env from the repo root (api/src or api/dist -> ../../.env).
// Variables already set in the environment (e.g. by Docker) take precedence.
import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.resolve(__dirname, "../../../.env"), quiet: true });

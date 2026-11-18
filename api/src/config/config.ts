// The API's configuration, parsed and validated once at startup from the root .env and
// process.env. Importing this module throws if any value is invalid, so the API fails fast.
// Tests should import loadConfig from ./loadConfig instead, which touches no environment.
import "./env"; // loads the root .env before anything is read
import { Config, loadConfig } from "./loadConfig";

export type { Config };
export const config: Config = loadConfig();

import path from "node:path";
import { fileURLToPath } from "node:url";
import nextEnv from "@next/env";

// Load the project-wide .env from the repo root (Next only reads web/.env* by default).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
nextEnv.loadEnvConfig(root);

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export", // fully static site: `next build` writes plain HTML/JS/CSS to ./out
  images: { unoptimized: true },
};

export default nextConfig;

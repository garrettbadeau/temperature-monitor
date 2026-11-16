import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import path from "path";
import { Pool } from "pg";
import * as schema from "./schema";

export function createDb(connectionString: string) {
  const pool = new Pool({ connectionString });
  return { pool, db: drizzle(pool, { schema }) };
}

export type Db = ReturnType<typeof createDb>["db"];

// One shared connection per process: call connectDb() once at startup, then getDb() anywhere.
let shared: ReturnType<typeof createDb> | undefined;

export function connectDb(connectionString: string): Db {
  shared ??= createDb(connectionString);
  return shared.db;
}

export function getDb(): Db {
  if (!shared) throw new Error("connectDb() must be called before getDb()");
  return shared.db;
}

// Apply pending migrations (src/ and dist/ both sit one level below the package root).
// The first migration is idempotent so it also adopts databases created before migrations.
export function runMigrations(db: Db): Promise<void> {
  return migrate(db, { migrationsFolder: path.resolve(__dirname, "../drizzle") });
}

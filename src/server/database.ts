import pg from "pg";
import type { PoolClient } from "pg";
import type { Config } from "./config.ts";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export type Db = PoolClient;

export function createPool(config: Config) {
  const connection = new URL(config.databaseUrl);
  const hosted = config.authMode === "supabase";
  if (hosted) connection.searchParams.delete("sslmode");
  const pool = new pg.Pool({
    connectionString: connection.toString(),
    ...(hosted ? { ssl: { rejectUnauthorized: true,
      ca: readFileSync(resolve("assets/certificates/supabase-ca.crt"), "utf8") } } : {}),
    // Explicit password prevents pgpass fallback to the user's home directory.
    password: new URL(config.databaseUrl).password,
    max: config.authMode === "supabase" ? 2 : 5,
    connectionTimeoutMillis: config.authMode === "supabase" ? 10000 : 3000,
    idleTimeoutMillis: 60000,
    allowExitOnIdle: true,
    statement_timeout: 10000,
    application_name: "pt-market-api",
  });
  pool.on("error", () => console.error(JSON.stringify({ event: "database_pool_error" })));
  return pool;
}

export async function transaction<T>(pool: pg.Pool, userId: string | null, work: (db: Db) => Promise<T>, internal = false): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Transaction-local claims prevent identity from leaking through pooled connections.
    await db.query("SELECT set_config('request.jwt.claims', $1, true), set_config('request.buyer_company_id', '', true)",
      [JSON.stringify(internal ? { internal: "jobs" } : { sub: userId })]);
    const result = await work(db);
    await db.query("COMMIT");
    return result;
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

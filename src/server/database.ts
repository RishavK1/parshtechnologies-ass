import pg from "pg";
import type { PoolClient } from "pg";
import type { Config } from "./config.ts";

export type Db = PoolClient;

export function createPool(config: Config) {
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    // Explicit password prevents pgpass fallback to the user's home directory.
    password: new URL(config.databaseUrl).password,
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 10000,
    allowExitOnIdle: true,
    statement_timeout: 10000,
    application_name: "pt-market-api",
  });
  pool.on("error", () => console.error(JSON.stringify({ event: "database_pool_error" })));
  return pool;
}

export async function transaction<T>(pool: pg.Pool, userId: string | null, work: (db: Db) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    // Transaction-local claims prevent identity from leaking through pooled connections.
    await db.query("SELECT set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId })]);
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

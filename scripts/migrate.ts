import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import pg from "pg";

const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required.");
const db = new pg.Client({ connectionString, password: new URL(connectionString).password });
await db.connect();
try {
  await db.query("SELECT pg_advisory_lock(52617001)");
  await db.query(`CREATE TABLE IF NOT EXISTS public.pt_market_migrations
    (name text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`);
  for (const name of (await readdir("supabase/migrations")).filter(name => name.endsWith(".sql")).sort()) {
    const sql = await readFile(`supabase/migrations/${name}`, "utf8");
    const hash = createHash("sha256").update(sql).digest("hex");
    const previous = await db.query("SELECT sha256 FROM public.pt_market_migrations WHERE name=$1", [name]);
    if (previous.rows.length) {
      if (previous.rows[0].sha256 !== hash) throw new Error(`Applied migration changed: ${name}. Add a new migration instead.`);
      continue;
    }
    await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO public.pt_market_migrations(name,sha256) VALUES($1,$2)", [name, hash]);
      await db.query("COMMIT");
      console.log(`Applied ${name}`);
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
} finally {
  await db.query("SELECT pg_advisory_unlock(52617001)");
  await db.end();
}

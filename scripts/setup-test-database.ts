import { writeFile, access } from "node:fs/promises";
import pg from "pg";

if (process.env.APP_ENV === "production") throw new Error("Local test setup only.");
const source = new URL(process.env.DATABASE_URL!);
const owner = new URL(process.env.MIGRATION_DATABASE_URL!);
if (source.hostname !== "127.0.0.1" || source.pathname !== "/pt_market_dev" || owner.pathname !== "/pt_market_dev") {
  throw new Error("Expected the isolated local development database.");
}
try { await access(".env.test.local"); throw new Error("Test environment already exists; do not overwrite it."); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
owner.pathname = "/postgres";
const db = new pg.Client({ connectionString: owner.toString(), password: owner.password });
await db.connect();
try {
  const existing = await db.query("SELECT 1 FROM pg_database WHERE datname='pt_market_test'");
  if (existing.rows.length) throw new Error("Test database already exists; inspect it rather than replacing it.");
  await db.query("CREATE DATABASE pt_market_test TEMPLATE pt_market_dev");
  await db.query("REVOKE ALL ON DATABASE pt_market_test FROM PUBLIC");
  await db.query("GRANT CONNECT ON DATABASE pt_market_test TO pt_market_app");
  source.pathname = "/pt_market_test";
  owner.pathname = "/pt_market_test";
  await writeFile(".env.test.local", `DATABASE_URL=${source}\nMIGRATION_DATABASE_URL=${owner}\nAPP_ENV=test\n`, { flag: "wx", mode: 0o600 });
  console.log("Created separate pt_market_test database from the migrated/seeded development template.");
} finally { await db.end(); }

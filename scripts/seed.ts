import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import pg from "pg";

if (process.env.APP_ENV === "production" || process.env.NODE_ENV === "production") throw new Error("Demo seeding is local-only.");
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString || !new URL(connectionString).pathname.startsWith("/pt_market_")) throw new Error("Use a named PT Market local database.");
const db = new pg.Client({ connectionString, password: new URL(connectionString).password });
await db.connect();

const ids = {
  admin: "11111111-1111-4111-8111-111111111101",
  buyer: "11111111-1111-4111-8111-111111111102",
  otherBuyer: "11111111-1111-4111-8111-111111111103",
  supplier: "11111111-1111-4111-8111-111111111104",
  otherSupplier: "11111111-1111-4111-8111-111111111105",
  unverifiedSupplier: "11111111-1111-4111-8111-111111111106",
  member: "11111111-1111-4111-8111-111111111107",
  unverifiedBuyer: "11111111-1111-4111-8111-111111111108",
};
const companies = {
  buyer: "22222222-2222-4222-8222-222222222201",
  otherBuyer: "22222222-2222-4222-8222-222222222202",
  supplier: "22222222-2222-4222-8222-222222222203",
  otherSupplier: "22222222-2222-4222-8222-222222222204",
  unverifiedSupplier: "22222222-2222-4222-8222-222222222205",
  unverifiedBuyer: "22222222-2222-4222-8222-222222222206",
};
const categoryNames = [
  ["Packaging", "packaging", "material", ["kraft", "plastic"]],
  ["Apparel & Uniforms", "apparel-uniforms", "colour", ["navy", "white"]],
  ["Electronic Components", "electronic-components", "grade", ["standard", "industrial"]],
  ["Food Ingredients", "food-ingredients", "grade", ["food", "organic"]],
  ["Industrial Supplies", "industrial-supplies", "material", ["steel", "aluminium"]],
  ["Office & Hospitality", "office-hospitality", "colour", ["black", "white"]],
] as const;
try {
  await db.query("BEGIN");
  for (const [label, userId] of Object.entries(ids)) {
    await db.query("INSERT INTO market.profiles(id,display_name) VALUES($1,$2) ON CONFLICT DO NOTHING", [userId, `Demo ${label}`]);
  }
  await db.query("INSERT INTO market.admin_users VALUES($1) ON CONFLICT DO NOTHING", [ids.admin]);
  for (const [label, companyId] of Object.entries(companies)) {
    const key = label as keyof typeof companies;
    const kind = label.toLowerCase().includes("supplier") ? "supplier" : "buyer";
    const verified = label.startsWith("unverified") ? "unverified" : "approved";
    await db.query(`INSERT INTO market.companies(id,kind,name,created_by,verification_status)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [companyId, kind, `Demo ${label} business`, ids[key], verified]);
    await db.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner') ON CONFLICT DO NOTHING", [companyId, ids[key]]);
    if (kind === "supplier") await db.query("INSERT INTO market.supplier_profiles(company_id,public_name) VALUES($1,$2) ON CONFLICT DO NOTHING", [companyId, `Demo ${label}`]);
  }
  await db.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'member') ON CONFLICT DO NOTHING", [companies.buyer, ids.member]);
  const categories: Record<string, string> = {};
  for (const [label, slug, key, values] of categoryNames) {
    const category = await db.query(`INSERT INTO market.categories(name,slug) VALUES($1,$2)
      ON CONFLICT(slug) DO UPDATE SET slug=EXCLUDED.slug RETURNING id`, [label, slug]);
    const categoryId = category.rows[0].id;
    categories[slug] = categoryId;
    const definitions = {
      [key]: { label: key, required: true, values },
      size: { label: "Size", required: true, values: ["small", "large"] },
    };
    await db.query("INSERT INTO market.attribute_schemas(category_id,version,definitions) VALUES($1,1,$2) ON CONFLICT DO NOTHING", [categoryId, JSON.stringify(definitions)]);
    await db.query("INSERT INTO market.category_rules(category_id,moq,pack_size,lead_time_days) VALUES($1,100,10,7) ON CONFLICT DO NOTHING", [categoryId]);
  }
  await db.query(`INSERT INTO market.commission_rules(id,rate_bps,starts_at)
    VALUES('44444444-4444-4444-8444-444444444401',1000,'2026-01-01T00:00:00Z') ON CONFLICT DO NOTHING`);
  const schema = await db.query("SELECT id FROM market.attribute_schemas WHERE category_id=$1 AND version=1", [categories.packaging]);
  const products = {
    supplier: "33333333-3333-4333-8333-333333333301",
    otherSupplier: "33333333-3333-4333-8333-333333333302",
  };
  for (const key of ["supplier", "otherSupplier"] as const) {
    const options = { material: ["kraft", "plastic"], size: ["small", "large"] };
    await db.query(`INSERT INTO market.products(id,supplier_id,category_id,schema_id,sku,name,allowed_options,tax_bps,inventory_mode,state)
      VALUES($1,$2,$3,$4,'BOX-001',$5,$6,1800,'product','published') ON CONFLICT DO NOTHING`,
    [products[key], companies[key], categories.packaging, schema.rows[0].id, `Demo ${key} bulk boxes`, JSON.stringify(options)]);
    for (const [quantity, price] of [[100, 10], [500, 9], [1000, 8]]) {
      await db.query("INSERT INTO market.price_tiers VALUES($1,$2,$3) ON CONFLICT DO NOTHING", [products[key], quantity, price]);
    }
    await db.query("INSERT INTO market.inventory_balances(product_id,configuration_key,quantity) VALUES($1,'base',2000) ON CONFLICT DO NOTHING", [products[key]]);
    await db.query("UPDATE market.supplier_profiles SET category_ids=$2 WHERE company_id=$1 AND cardinality(category_ids)=0", [companies[key], [categories.packaging]]);
  }
  await db.query("COMMIT");
  await mkdir(".local", { recursive: true, mode: 0o700 });
  let access: { ids: typeof ids; companies: typeof companies; products: typeof products; categories: typeof categories; tokens: Record<string, string> };
  try { access = JSON.parse(await readFile(".local/demo-access.json", "utf8")); }
  catch { access = { ids, companies, products, categories, tokens: Object.fromEntries(Object.keys(ids).map(key => [key, randomBytes(32).toString("base64url")])) }; }
  access = { ...access, ids, companies, products, categories };
  await writeFile(".local/demo-access.json", JSON.stringify(access, null, 2), { mode: 0o600 });
  const tokenMap = Object.fromEntries(Object.entries(access.tokens).map(([label, token]) => [token, ids[label as keyof typeof ids]]));
  const env = await readFile(".env.local", "utf8");
  let nextEnv = env.replace(/^LOCAL_AUTH_TOKENS=.*$/m, `LOCAL_AUTH_TOKENS=${JSON.stringify(tokenMap)}`);
  if (!/^LOCAL_PAYMENT_SECRET=.+$/m.test(nextEnv)) nextEnv += `\nLOCAL_PAYMENT_SECRET=${randomBytes(32).toString("base64url")}\n`;
  if (!/^JOBS_WORKER_SECRET=.+$/m.test(nextEnv)) nextEnv += `\nJOBS_WORKER_SECRET=${randomBytes(32).toString("base64url")}\n`;
  await writeFile(".env.local", nextEnv, { mode: 0o600 });
  console.log("Seeded six categories and isolated demo actors/products. Local API credentials: .local/demo-access.json (not committed).");
} catch (error) {
  await db.query("ROLLBACK");
  throw error;
} finally {
  await db.end();
}

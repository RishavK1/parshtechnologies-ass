import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { access, ownerDb } from "./helpers.ts";

const url = process.env.DATABASE_URL!;
const db = new pg.Client({ connectionString: url, password: new URL(url).password });
const owner = ownerDb();

before(async () => { await db.connect(); await owner.connect(); });
after(async () => { await db.end(); await owner.end(); });

async function asUser<T>(id: string | null, work: () => Promise<T>) {
  await db.query("BEGIN");
  try {
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: id })]);
    return await work();
  } finally { await db.query("ROLLBACK"); }
}
async function deniedWrite(sql: string, args: unknown[]) {
  await db.query("SAVEPOINT denied_write");
  try {
    const result = await db.query(sql, args);
    assert.equal(result.rowCount, 0, "A denied write must not modify a row.");
  } catch (error) {
    assert.ok(["42501", "23514", "23503"].includes((error as { code: string }).code));
  } finally { await db.query("ROLLBACK TO SAVEPOINT denied_write"); }
}

test("runtime role cannot bypass RLS, create roles/databases, or create schema objects", async () => {
  const role = await db.query("SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname=current_user");
  assert.deepEqual(role.rows[0], { rolsuper: false, rolbypassrls: false, rolcreatedb: false, rolcreaterole: false });
  await asUser(access.ids.buyer, async () => {
    await deniedWrite("CREATE TABLE market.illegal_test_table(id integer)", []);
  });
});
test("every market table has RLS and the runtime is not its owner", async () => {
  const result = await owner.query(`SELECT c.relname,c.relrowsecurity,pg_get_userbyid(c.relowner) AS owner
    FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='market' AND c.relkind='r'`);
  assert.ok(result.rows.length >= 20);
  for (const row of result.rows) {
    assert.equal(row.relrowsecurity, true, row.relname);
    assert.notEqual(row.owner, "pt_market_app", row.relname);
  }
});
test("anonymous company/membership/profile/verification/inventory/audit reads return no private rows", async () => {
  await asUser(null, async () => {
    for (const table of ["companies", "memberships", "profiles", "verifications", "inventory_balances", "inventory_movements", "audit_events", "commission_rules", "admin_users"]) {
      const result = await db.query(`SELECT * FROM market.${table}`);
      assert.equal(result.rows.length, 0, table);
    }
    assert.ok((await db.query("SELECT * FROM market.categories WHERE active")).rows.length >= 6);
    assert.ok((await db.query("SELECT * FROM market.products WHERE id=$1", [access.products.supplier])).rows.length === 1);
  });
});
test("buyer reads their company but cannot select/update another buyer company", async () => {
  await asUser(access.ids.buyer, async () => {
    assert.equal((await db.query("SELECT id FROM market.companies WHERE id=$1", [access.companies.buyer])).rows.length, 1);
    assert.equal((await db.query("SELECT id FROM market.companies WHERE id=$1", [access.companies.otherBuyer])).rows.length, 0);
    await deniedWrite("UPDATE market.companies SET name='stolen' WHERE id=$1 RETURNING id", [access.companies.otherBuyer]);
  });
  assert.notEqual((await owner.query("SELECT name FROM market.companies WHERE id=$1", [access.companies.otherBuyer])).rows[0].name, "stolen");
});
test("supplier sees own tiers/stock but no competitor product/tiers/stock", async () => {
  await asUser(access.ids.supplier, async () => {
    assert.equal((await db.query("SELECT id FROM market.products WHERE id=$1", [access.products.supplier])).rows.length, 1);
    assert.equal((await db.query("SELECT id FROM market.products WHERE id=$1", [access.products.otherSupplier])).rows.length, 0);
    for (const table of ["price_tiers", "inventory_balances"]) {
      assert.ok((await db.query(`SELECT * FROM market.${table} WHERE product_id=$1`, [access.products.supplier])).rows.length > 0);
      assert.equal((await db.query(`SELECT * FROM market.${table} WHERE product_id=$1`, [access.products.otherSupplier])).rows.length, 0);
    }
    await deniedWrite("UPDATE market.products SET name='stolen' WHERE id=$1 RETURNING id", [access.products.otherSupplier]);
    await deniedWrite("DELETE FROM market.price_tiers WHERE product_id=$1 RETURNING product_id", [access.products.otherSupplier]);
  });
  assert.notEqual((await owner.query("SELECT name FROM market.products WHERE id=$1", [access.products.otherSupplier])).rows[0].name, "stolen");
  assert.equal((await owner.query("SELECT * FROM market.price_tiers WHERE product_id=$1", [access.products.otherSupplier])).rows.length, 3);
});
test("cross-tenant inserts and reassignment fail", async () => {
  await asUser(access.ids.buyer, async () => {
    await deniedWrite("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner') RETURNING id", [access.companies.otherBuyer, access.ids.buyer]);
    await deniedWrite("INSERT INTO market.addresses(company_id,label,line1,city,region,postal_code) VALUES($1,'x','x','x','x','411001') RETURNING id", [access.companies.otherBuyer]);
  });
  await asUser(access.ids.supplier, async () => {
    await deniedWrite("UPDATE market.products SET supplier_id=$2 WHERE id=$1 RETURNING id", [access.products.supplier, access.companies.otherSupplier]);
  });
});
test("member can read company rows but cannot add owners", async () => {
  await asUser(access.ids.member, async () => {
    assert.ok((await db.query("SELECT * FROM market.memberships WHERE company_id=$1", [access.companies.buyer])).rows.length >= 2);
    await deniedWrite("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner') RETURNING id", [access.companies.buyer, access.ids.otherBuyer]);
  });
});
test("runtime cannot insert admin grants; audit and schema history are immutable", async () => {
  await asUser(access.ids.buyer, async () => {
    await deniedWrite("INSERT INTO market.admin_users(user_id) VALUES($1) RETURNING user_id", [access.ids.buyer]);
    await deniedWrite("UPDATE market.attribute_schemas SET definitions='{}' WHERE category_id=$1 RETURNING id", [access.categories.packaging]);
    await deniedWrite("DELETE FROM market.audit_events RETURNING id", []);
    await deniedWrite("INSERT INTO market.audit_events(actor_id,action,entity_id) VALUES($1,'forged',$2) RETURNING id", [access.ids.admin, randomUUID()]);
  });
});
test("database prevents negative balances and duplicate tier thresholds", async () => {
  await asUser(access.ids.supplier, async () => {
    await deniedWrite("UPDATE market.inventory_balances SET quantity=-1 WHERE product_id=$1 RETURNING product_id", [access.products.supplier]);
    await db.query("SAVEPOINT duplicate_tier");
    await assert.rejects(db.query("INSERT INTO market.price_tiers VALUES($1,100,1)", [access.products.supplier]), { code: "23505" });
    await db.query("ROLLBACK TO SAVEPOINT duplicate_tier");
  });
});
test("company creator loses access after membership is removed by a remaining owner", async () => {
  const companyId = randomUUID();
  await owner.query("BEGIN");
  try {
    await owner.query("INSERT INTO market.companies(id,kind,name,created_by) VALUES($1,'buyer','RLS creator test',$2)", [companyId, access.ids.buyer]);
    await owner.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner')", [companyId, access.ids.otherBuyer]);
    await owner.query("SET LOCAL ROLE pt_market_app");
    await owner.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: access.ids.buyer })]);
    assert.equal((await owner.query("SELECT * FROM market.companies WHERE id=$1", [companyId])).rows.length, 0);
    await assert.rejects(owner.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner')", [companyId, access.ids.buyer]), { code: "42501" });
  } finally { await owner.query("ROLLBACK"); }
});
test("pooled transaction claims do not persist after rollback", async () => {
  await asUser(access.ids.admin, async () => assert.equal((await db.query("SELECT market_private.is_admin() AS allowed")).rows[0].allowed, true));
  // PostgreSQL can leave an empty custom-setting value after SET LOCAL rolls back.
  await db.query("SELECT set_config('request.jwt.claims','',false)");
  assert.equal((await db.query("SELECT market_private.is_admin() AS allowed")).rows[0].allowed, false);
});

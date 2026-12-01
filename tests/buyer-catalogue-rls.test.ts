import assert from "node:assert/strict";
import test from "node:test";
import { access, ownerDb } from "./helpers.ts";

// Run only against the isolated test DB after applying migration 016.
// All fixture changes are rolled back, including the dual-role membership.
test("dual-role public product, tier and stock reads require a live selected buyer workspace", async () => {
  const db = ownerDb();
  await db.connect();
  await db.query("BEGIN");
  try {
    await db.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'member')",
      [access.companies.buyer, access.ids.supplier]);
    await db.query("SET LOCAL ROLE pt_market_app");
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: access.ids.supplier })]);
    const competitor = access.products.otherSupplier;
    const visible = async (expected: boolean) => {
      assert.equal((await db.query("SELECT id FROM market.products WHERE id=$1", [competitor])).rowCount! > 0, expected);
      assert.equal((await db.query("SELECT * FROM market.price_tiers WHERE product_id=$1", [competitor])).rowCount! > 0, expected);
      assert.equal((await db.query("SELECT market_private.available_stock($1,'base') AS stock", [competitor])).rows[0].stock !== null, expected);
    };
    for (const selection of ["", access.companies.supplier, access.companies.otherBuyer]) {
      await db.query("SELECT set_config('request.buyer_company_id',$1,true)", [selection]);
      await visible(false);
    }
    await db.query("SELECT set_config('request.buyer_company_id',$1,true)", [access.companies.buyer]);
    await visible(true);
    // Buyer context does not expose private inventory rows or permit competitor writes.
    assert.equal((await db.query("SELECT * FROM market.inventory_balances WHERE product_id=$1", [competitor])).rowCount, 0);
    assert.equal((await db.query("UPDATE market.products SET name='forbidden' WHERE id=$1 RETURNING id", [competitor])).rowCount, 0);
    await db.query("RESET ROLE");
    await db.query("UPDATE market.companies SET status='suspended' WHERE id=$1", [access.companies.buyer]);
    await db.query("SET LOCAL ROLE pt_market_app");
    await visible(false);
    await db.query("RESET ROLE");
    await db.query("UPDATE market.companies SET status='active' WHERE id=$1", [access.companies.buyer]);
    await db.query("UPDATE market.profiles SET status='suspended' WHERE id=$1", [access.ids.supplier]);
    await db.query("SET LOCAL ROLE pt_market_app");
    await visible(false);
    await db.query("RESET ROLE");
    await db.query("UPDATE market.profiles SET status='active' WHERE id=$1", [access.ids.supplier]);
    await db.query("DELETE FROM market.memberships WHERE company_id=$1 AND user_id=$2", [access.companies.buyer, access.ids.supplier]);
    await db.query("SET LOCAL ROLE pt_market_app");
    await visible(false);
  } finally {
    await db.query("ROLLBACK");
    await db.end();
  }
});

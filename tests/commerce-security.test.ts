import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access, ownerDb } from "./helpers.ts";

const app = phaseTwoApp();
after(async () => app.close());
const { api } = app;

test("financial rows are invisible to anonymous, other buyers and other suppliers in PostgreSQL", async () => {
  const row = await app.buy(await app.product());
  const paid = await app.fund(row.id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const db = ownerDb(); await db.connect();
  try {
    for (const userId of [null, access.ids.otherBuyer, access.ids.otherSupplier]) {
      await db.query("BEGIN");
      await db.query("SET LOCAL ROLE pt_market_app");
      await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId })]);
      for (const [table, field, value] of [
        ["orders", "id", paid.data.order_id], ["order_items", "order_id", paid.data.order_id],
        ["checkouts", "id", row.id], ["payment_attempts", "checkout_id", row.id],
        ["inventory_reservations", "checkout_id", row.id], ["commission_entries", "order_id", paid.data.order_id],
        ["supplier_settlements", "order_id", paid.data.order_id],
      ]) {
        assert.equal((await db.query(`SELECT * FROM market.${table} WHERE ${field}=$1`, [value])).rows.length, 0, `${userId}:${table}`);
      }
      await db.query("ROLLBACK");
    }
  } finally { await db.end(); }
});
test("buyers cannot enter supplier/admin settlement views and identity headers cannot forge payment-worker access", async () => {
  assert.equal((await api("GET", "/supplier/settlements", "buyer")).status, 403);
  assert.equal((await api("GET", "/admin/settlements", "buyer")).status, 403);
  const response = await app.handle(new Request("http://localhost/api/v1/orders", {
    headers: { "x-user-id": access.ids.admin, "x-internal": "payments", "x-role": "admin" },
  }));
  assert.equal(response.status, 401);
});
test("supplier delivery defaults cannot be overwritten by a different company through RLS", async () => {
  await api("PUT", "/supplier/terms", "supplier", { supplier_id: access.companies.supplier, delivery_fee: "0", delivery_tax_bps: 0 });
  const db = ownerDb(); await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL ROLE pt_market_app");
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: access.ids.otherSupplier })]);
    const result = await db.query("UPDATE market.supplier_terms SET delivery_fee=999 WHERE supplier_id=$1 RETURNING supplier_id", [access.companies.supplier]);
    assert.equal(result.rows.length, 0);
    await db.query("ROLLBACK");
  } finally { await db.end(); }
});
test("idempotency cache cannot bypass current company membership", async () => {
  const company = await api("POST", "/companies", "buyer", { kind: "buyer", name: `Cache access ${randomUUID()}` });
  const companyId = company.data.id;
  const db = ownerDb(); await db.connect();
  try { await db.query("UPDATE market.companies SET verification_status='approved' WHERE id=$1", [companyId]); }
  finally { await db.end(); }
  const product = await app.product();
  const body = { buyer_id: companyId, items: [app.line(product)] };
  const key = randomUUID();
  assert.equal((await api("POST", "/direct-quotations", "buyer", body, key)).status, 200);
  const added = await api("POST", `/companies/${companyId}/members`, "buyer", { user_id: access.ids.otherBuyer, role: "owner" });
  assert.equal(added.status, 200);
  const members = await api("GET", `/companies/${companyId}/members`, "otherBuyer");
  const previous = members.data.items.find((member: { user_id: string }) => member.user_id === access.ids.buyer);
  assert.equal((await api("DELETE", `/companies/${companyId}/members/${previous.id}`, "otherBuyer")).status, 200);
  assert.equal((await api("POST", "/direct-quotations", "buyer", body, key)).status, 404);
});
test("stock adjustment cannot consume reserved inventory or change tracked units during checkout", async () => {
  const product = await app.product({ stock: "100" });
  await app.buy(product);
  assert.equal((await api("POST", `/supplier/products/${product}/inventory-adjustments`, "supplier", {
    delta: "-1", request_key: randomUUID(), reason: "Cannot consume a buyer hold",
  })).error.code, "INSUFFICIENT_STOCK");
  assert.equal((await api("PATCH", `/supplier/products/${product}`, "supplier", { unit: "kg" })).error.code, "STOCK_CONFIGURATION_CONFLICT");
});

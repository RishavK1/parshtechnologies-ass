import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access, ownerDb } from "./helpers.ts";
import { readCsv, exportCsv } from "../src/server/imports/csv.ts";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";

const app = phaseTwoApp();
const { api } = app;
after(async () => app.close());
async function owner<T>(work: (db: ReturnType<typeof ownerDb>) => Promise<T>) {
  const db = ownerDb(); await db.connect();
  try { return await work(db); } finally { await db.end(); }
}

test("CSV bounds reject invalid encoding, missing headers, oversized records and null bytes", () => {
  for (const csv of ["sku\n\0", "sku\n\ufffd", "sku\n" + "a".repeat(140000)]) {
    assert.throws(() => readCsv(csv, ["sku"], ["sku"]), { code: "CSV_ENCODING_SIZE" });
  }
  assert.throws(() => readCsv("unknown\nvalue", ["sku"], ["sku"]), { code: "CSV_HEADERS" });
  assert.throws(() => readCsv("sku\n" + "a".repeat(33000), ["sku"], ["sku"]), { code: "INVALID_CSV" });
  const multiline = readCsv('sku,description\nBOX,"line 1\nline 2"\n', ["sku","description"], ["sku"]);
  assert.equal(multiline[0].data.description, "line 1\nline 2");
  assert.equal(multiline[0].line, 3);
});
test("invalid tier schedules show errors for the affected rows and cannot mutate prices", async () => {
  const product = await app.product();
  const sku = (await api("GET", `/supplier/products/${product}`, "supplier")).data.sku;
  for (const tiers of [
    [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "100.0", unit_price: "9" }],
    [{ min_quantity: "500", unit_price: "10" }],
    [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "500", unit_price: "11" }],
  ]) {
    const imported = await api("POST", "/imports", "supplier", { company_id: access.companies.supplier, type: "price_tiers",
      csv: exportCsv(tiers.map(tier => ({ sku, ...tier })), ["sku","min_quantity","unit_price"]) });
    const preview = await api("POST", `/imports/${imported.data.id}/validate`, "supplier");
    assert.equal(preview.status, 200, JSON.stringify(preview));
    assert.equal(preview.data.state, "invalid");
    assert.ok(preview.data.rows.some((row: { errors: unknown[] }) => row.errors.length));
    assert.equal((await api("POST", `/imports/${imported.data.id}/cancel`, "supplier")).status, 200);
    assert.equal((await api("POST", `/imports/${imported.data.id}/validate`, "supplier")).status, 409);
  }
  const prices = await api("GET", `/supplier/products/${product}/tiers`, "supplier");
  assert.equal(prices.data[0].unit_price, "10.0000");
});
test("catalogue import cannot choose supplier ownership or evade stock rules", async () => {
  const product = await app.product();
  const sku = (await api("GET", `/supplier/products/${product}`, "supplier")).data.sku;
  for (const patch of [{ supplier_id: access.companies.otherSupplier }, { inventory_mode: "none" }]) {
    const imported = await api("POST", "/imports", "supplier", { company_id: access.companies.supplier, type: "catalogue",
      csv: exportCsv([{ sku, product: JSON.stringify(patch) }], ["sku","product"]) });
    const preview = await api("POST", `/imports/${imported.data.id}/validate`, "supplier");
    assert.equal(preview.status, 200, JSON.stringify(preview));
    assert.equal(preview.data.state, "invalid");
  }
});
test("import views and templates are authenticated and isolated", async () => {
  const uploaded = await api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order", csv: "quantity,configuration\n100,{}" });
  assert.equal((await api("GET", `/imports/${uploaded.data.id}`, "otherBuyer")).status, 404);
  assert.equal((await api("GET", `/imports/${uploaded.data.id}/rows`, "otherSupplier")).status, 404);
  assert.equal((await api("GET", "/imports")).status, 200);
  assert.equal((await api("GET", "/import-templates/buyer_order")).status, 200);
  assert.equal((await api("GET", "/import-templates/unknown")).status, 422);
  const malformed = await api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order",
    csv: 'quantity,configuration\n100,"broken' });
  const invalid = await api("POST", `/imports/${malformed.data.id}/validate`);
  assert.equal(invalid.data.state, "invalid");
  assert.equal(invalid.data.summary.file_error, true);
  const rows = await api("GET", `/imports/${malformed.data.id}/rows`);
  assert.equal(rows.data.items[0].errors[0].code, "INVALID_CSV");
});
test("confirmed reference matches prepayment proforma without creating a premature order", async () => {
  const checkout = await app.buy(await app.product());
  const doc = await api("POST", `/checkouts/${checkout.id}/proforma`);
  assert.equal(doc.status, 200);
  assert.ok(doc.data.filename.startsWith(checkout.order_reference));
  assert.equal((await owner(db => db.query("SELECT id FROM market.orders WHERE id=$1", [checkout.order_reference]))).rows.length, 0);
  const paid = await app.fund(checkout.id);
  assert.equal(paid.data.order_id, checkout.order_reference);
  const docs = await api("GET", `/orders/${paid.data.order_id}/documents`);
  assert.ok(docs.data.some((row: { id: string }) => row.id === doc.data.id));
});
test("multi-category supplier checkout uses the required MULTI naming convention", async () => {
  const category = await api("POST", "/admin/categories", "admin", {
    name: "Mixed document fixture", slug: `mixed-${randomUUID()}`,
    definitions: { material: { label: "Material", required: true, values: ["kraft","plastic"] },
      size: { label: "Size", required: true, values: ["small","large"] } },
    rules: { moq: "100", pack_size: "10", lead_time_days: 1, required_compliance: [] },
  });
  const schema = await api("GET", `/categories/${category.data.id}`, "");
  const first = await app.product({ mode: "none" });
  const second = await app.product({ mode: "none" });
  assert.equal((await api("PATCH", `/supplier/products/${second}`, "supplier", {
    category_id: category.data.id, schema_id: schema.data.schema.id,
  })).status, 200);
  await api("POST", `/supplier/products/${second}/publish`, "supplier");
  const quotation = await api("POST", "/direct-quotations", "buyer", { buyer_id: access.companies.buyer,
    items: [app.line(first),app.line(second)] });
  const accepted = await api("POST", `/direct-quotations/${quotation.data.quotations[0].id}/accept`);
  const checkout = await api("POST", "/checkouts", "buyer", { acceptance_id: accepted.data.id, address_id: await app.address() });
  const doc = await api("POST", `/checkouts/${checkout.data.id}/proforma`);
  assert.equal(doc.status, 200);
  assert.match(doc.data.filename, /_MULTI_\d{4}-\d{2}-\d{2}_proforma\.pdf$/);
});
test("worker expiry releases stock and purges only explicitly deleted upload bytes", async () => {
  const product = await app.product({ stock: "100" });
  const checkout = await app.buy(product);
  const bytes = Buffer.from("%PDF-1.7 cleanup fixture");
  async function upload() {
    const intent = await api("POST", "/files/uploads", "buyer", { company_id: access.companies.buyer, filename: "cleanup.pdf", purpose: "verification", mime_type: "application/pdf", size: bytes.length });
    await app.handle(new Request(`http://localhost/api/v1/files/${intent.data.id}/content`, { method: "PUT", headers: {
      authorization: `Bearer ${access.tokens.buyer}`, "content-type": "application/pdf",
    }, body: bytes }));
    await api("POST", `/files/${intent.data.id}/confirm`);
    return intent.data.id as string;
  }
  const deletedId = await upload();
  const retainedId = await upload();
  await api("DELETE", `/files/${deletedId}`);
  const secret = "expiry-test-worker-secret-32-characters-long";
  const worker = createApp({ ...readConfig(), workerSecret: secret, clock: () => new Date(Date.now() + 31 * 60000) });
  try {
    await owner(db => db.query("UPDATE market.checkouts SET expires_at=expires_at WHERE id=$1", [checkout.id]));
    // Many earlier tests retain stale checkouts. Expire this target first without
    // rewriting its immutable expiry by moving the worker clock sufficiently.
    for (let index = 0; index < 20; index++) {
      const response = await worker.handle(new Request("http://localhost/api/v1/internal/jobs/run", {
        method: "POST", headers: { "x-worker-secret": secret, "content-type": "application/json" }, body: '{"limit":25}',
      }));
      assert.equal(response.status, 200, await response.clone().text());
      const row = await owner(db => db.query("SELECT state FROM market.checkouts WHERE id=$1", [checkout.id]));
      if (row.rows[0].state === "expired") break;
    }
    const row = await owner(db => db.query("SELECT state FROM market.checkouts WHERE id=$1", [checkout.id]));
    assert.equal(row.rows[0].state, "expired");
    const balance = await api("GET", `/supplier/products/${product}/inventory`, "supplier");
    assert.equal(balance.data.items[0].reserved, "0.0000");
    const removed = await owner(db => db.query("SELECT purged_at FROM market.files WHERE id=$1", [deletedId]));
    assert.ok(removed.rows[0].purged_at);
    const retained = await app.handle(new Request(`http://localhost/api/v1/files/${retainedId}/download`, { headers: { authorization: `Bearer ${access.tokens.buyer}` } }));
    assert.equal(retained.status, 200);
  } finally { await worker.close(); }
});
test("report formulas exclude cancellation and compute unit-separated fill rates", async () => {
  const start = new Date().toISOString();
  const first = await app.fund((await app.buy(await app.product())).id);
  const second = await app.fund((await app.buy(await app.product())).id);
  await api("POST", `/orders/${second.data.order_id}/cancel`, "buyer", { reason: "Report cancellation fixture" });
  await api("POST", `/orders/${first.data.order_id}/transitions`, "supplier", { state: "packed", reason: "Packed for report" });
  await api("POST", `/orders/${first.data.order_id}/shipments`, "supplier", { carrier: "Demo", tracking_reference: randomUUID() });
  for (const state of ["shipped","delivered"]) await api("POST", `/orders/${first.data.order_id}/transitions`, "supplier", { state, reason: "Report fixture" });
  const result = await api("GET", `/admin/reports/overview?date_from=${encodeURIComponent(start)}`, "admin");
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(Number(result.data.gmv), 1000);
  assert.equal(Number(result.data.commission), 100);
  assert.equal(result.data.fill_rate_by_unit[0].unit, "piece");
  assert.equal(Number(result.data.fill_rate_by_unit[0].fill_rate_percent), 100);
  assert.equal(Number(result.data.fill_rate_by_unit[0].confirmed_quantity), 100);
  assert.equal((await api("GET", "/admin/reports/overview?date_from=2099-01-01T00:00:00Z", "admin")).data.gmv, "0");
});
test("accounting CSV filters and access checks work without leaking another supplier", async () => {
  const start = new Date().toISOString();
  const paid = await app.fund((await app.buy(await app.product())).id);
  assert.equal(paid.status, 200);
  const paths = ["/admin/exports/orders", "/admin/exports/settlements"];
  for (const path of paths) {
    assert.equal((await api("GET", path, "buyer")).status, 403);
    const response = await app.handle(new Request(`http://localhost/api/v1${path}?supplier_id=${access.companies.supplier}&date_from=${encodeURIComponent(start)}`, {
      headers: { authorization: `Bearer ${access.tokens.admin}` },
    }));
    assert.equal(response.status, 200, await response.clone().text());
    const csv = await response.text();
    assert.ok(!csv.includes(access.companies.otherSupplier));
    assert.ok(csv.includes(paid.data.order_id));
  }
  assert.equal((await api("GET", `/supplier/exports/settlements?company_id=${access.companies.supplier}&supplier_id=${access.companies.otherSupplier}`, "supplier")).status, 403);
});

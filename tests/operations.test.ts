import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, mkdir } from "node:fs/promises";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { readConfig } from "../src/server/config.ts";
import { commerceApp } from "./commerce-helpers.ts";
import { access, ownerDb } from "./helpers.ts";
import { exportCsv, readCsv } from "../src/server/imports/csv.ts";
import { PDFDocument } from "pdf-lib";

const app = commerceApp();
const { api } = app;
const secret = "worker-test-only-secret-at-least-32-characters";
// A separate app would split the simulated payment provider; use the same config
// environment before constructing the worker-enabled app in the helper.
process.env.JOBS_WORKER_SECRET = secret;
const workerApp = commerceApp();
after(async () => { await app.close(); await workerApp.close(); delete process.env.JOBS_WORKER_SECRET; });
async function work(limit = 25) {
  const response = await workerApp.handle(new Request("http://localhost/api/v1/internal/jobs/run", {
    method: "POST", headers: { "x-worker-secret": secret, "content-type": "application/json" }, body: JSON.stringify({ limit }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return body.data;
}
async function dbWork<T>(work: (db: ReturnType<typeof ownerDb>) => Promise<T>) {
  const db = ownerDb(); await db.connect();
  try { return await work(db); } finally { await db.end(); }
}
async function targetJobs(documentIds: string[]) {
  // Older tests intentionally leave many events. Isolate document jobs for a
  // bounded worker test instead of assuming the backlog is empty.
  await dbWork(db => db.query("UPDATE market.background_jobs SET run_at='2099-01-01' WHERE state='pending' AND NOT(entity_id=ANY($1::uuid[]))", [documentIds]));
  for (let i = 0; i < 5; i++) {
    await dbWork(db => db.query("UPDATE market.background_jobs SET run_at='1990-01-01' WHERE entity_id=ANY($1::uuid[]) AND state='pending'", [documentIds]));
    await work();
    const state = await dbWork(db => db.query("SELECT state FROM market.documents WHERE id=ANY($1::uuid[])", [documentIds]));
    if (state.rows.every(row => ["generated", "superseded"].includes(row.state))) return;
    await dbWork(db => db.query("UPDATE market.background_jobs SET run_at=now() WHERE entity_id=ANY($1::uuid[]) AND state='pending'", [documentIds]));
  }
}

test("CSV quoting/BOM/newlines and injection-safe export", () => {
  const csv = '\ufeffsku,quantity,configuration\r\nBOX-001,100,"{""size"":""small""}"\r\n';
  const rows = readCsv(csv, ["sku","quantity","configuration"], ["sku","quantity"]);
  assert.equal(rows[0].data.configuration, '{"size":"small"}');
  assert.equal(rows[0].row, 2);
  assert.throws(() => readCsv('sku,sku\nx,y', ["sku"], ["sku"]), { code: "CSV_HEADERS" });
  assert.throws(() => readCsv('sku,quantity\n"broken,100', ["sku","quantity"], ["sku"]), { code: "INVALID_CSV" });
  assert.throws(() => readCsv("sku\n" + "x\n".repeat(201), ["sku"], ["sku"]), { code: "CSV_ROW_LIMIT" });
  const safe = exportCsv([{ value: " =HYPERLINK(\"bad\")" }, { value: "\t@SUM(A1)" }, { value: "ordinary, text" }], ["value"]);
  assert.ok(safe.includes("' =HYPERLINK"));
  assert.ok(safe.includes("'\t@SUM"));
});
test("worker requires a configured secret and is not an admin-role header", async () => {
  const response = await workerApp.handle(new Request("http://localhost/api/v1/internal/jobs/run", {
    method: "POST", headers: { "content-type": "application/json", "x-role": "admin" }, body: "{}",
  }));
  assert.equal(response.status, 401);
});
test("proforma is generated server-side and PDF text is readable by an independent parser", async () => {
  const checkout = await app.buy(await app.product());
  const doc = await api("POST", `/checkouts/${checkout.id}/proforma`);
  assert.equal(doc.status, 200, JSON.stringify(doc));
  await targetJobs([doc.data.id]);
  const response = await app.handle(new Request(`http://localhost/api/v1/documents/${doc.data.id}/download`, { headers: { authorization: `Bearer ${access.tokens.buyer}` } }));
  assert.equal(response.status, 200, await response.clone().text());
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.ok(bytes.subarray(0, 5).toString() === "%PDF-");
  assert.ok((await PDFDocument.load(bytes)).getPageCount() >= 1);
  await mkdir(".local/pdf-tests", { recursive: true });
  const path = `.local/pdf-tests/${doc.data.id}.pdf`;
  await writeFile(path, bytes);
  const { stdout } = await promisify(execFile)("pdftotext", [path, "-"]);
  assert.match(stdout, /PROFORMA/);
  assert.match(stdout, /PT-DEMO-/);
  assert.match(stdout, /1180.00/);
  assert.match(stdout, /not a guarantee/);
  assert.equal((await api("GET", `/documents/${doc.data.id}/download`, "otherBuyer")).status, 404);
});
test("confirmed orders generate PO/invoice and receipts only for real demo money confirmation", async () => {
  const checkout = await app.buy(await app.product());
  const paid = await app.fund(checkout.id);
  assert.equal(paid.status, 200);
  const orderId = paid.data.order_id;
  const ids: string[] = [];
  for (const type of ["purchase_order","invoice","receipt"]) {
    const created = await api("POST", `/orders/${orderId}/documents`, "buyer", { type });
    assert.equal(created.status, 200, JSON.stringify(created));
    ids.push(created.data.id);
    assert.equal((await api("POST", `/orders/${orderId}/documents`, "buyer", { type })).data.id, created.data.id);
  }
  assert.equal((await api("POST", `/orders/${orderId}/documents`, "buyer", { type: "packing_list" })).error.code, "PACKING_GATE");
  await targetJobs(ids);
  const documents = await api("GET", `/orders/${orderId}/documents`);
  assert.ok(documents.data.filter((doc: { id: string }) => ids.includes(doc.id)).every((doc: { state: string }) => doc.state === "generated"), JSON.stringify(documents));
  const detail = await api("GET", `/orders/${orderId}`);
  assert.equal(detail.data.readiness.documents_generated, true);
  await api("POST", `/orders/${orderId}/transitions`, "supplier", { state: "packed", reason: "Document fixture packed" });
  const packing = await api("POST", `/orders/${orderId}/documents`, "supplier", { type: "packing_list" });
  assert.equal(packing.status, 200);
  await targetJobs([packing.data.id]);
  const revisionKey = randomUUID();
  const revisionBody = { reason: "Reissued demo document with a correction note" };
  const revised = await api("POST", `/admin/documents/${ids[0]}/revisions`, "admin", revisionBody, revisionKey);
  assert.equal(revised.status, 200);
  assert.equal(revised.data.version, 2);
  assert.equal((await api("POST", `/admin/documents/${ids[0]}/revisions`, "admin", revisionBody, revisionKey)).data.id, revised.data.id);
  await targetJobs([revised.data.id]);
  const versions = await api("GET", `/orders/${orderId}/documents`);
  assert.equal(versions.data.find((doc: { id: string }) => doc.id === ids[0]).state, "superseded");
  const original = (await dbWork(db => db.query("SELECT object_key FROM market.documents WHERE id=$1", [ids[0]]))).rows[0];
  await unlink(join(readConfig().storagePath, "documents", original.object_key));
  const missing = await app.handle(new Request(`http://localhost/api/v1/documents/${ids[0]}/download`, { headers: { authorization: `Bearer ${access.tokens.buyer}` } }));
  assert.equal(missing.status, 503);
  assert.equal((await api("POST", `/admin/documents/${ids[0]}/retry`, "admin")).status, 200);
  await targetJobs([ids[0]]);
  const recovered = await api("GET", `/orders/${orderId}/documents`);
  assert.equal(recovered.data.find((doc: { id: string }) => doc.id === ids[0]).state, "superseded");
  const credit = await app.buy(await app.product());
  const approved = await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "admin", { amount: credit.snapshot.total, evidence: "Operations test credit approval" });
  assert.equal((await api("POST", `/orders/${approved.data.order_id}/documents`, "buyer", { type: "receipt" })).error.code, "RECEIPT_GATE");
});
test("buyer CSV previews validate every row, block invalid imports and apply once", async () => {
  const product = await app.product();
  const csv = exportCsv([{ product_id: product, quantity: "100", configuration: JSON.stringify({ material: "kraft", size: "small" }) }], ["product_id","quantity","configuration"]);
  const created = await api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order", csv });
  assert.equal(created.status, 200);
  const imported = created.data.id;
  assert.equal((await api("GET", `/imports/${imported}`)).data.state, "uploaded");
  const validation = await api("POST", `/imports/${imported}/validate`);
  assert.equal(validation.status, 200, JSON.stringify(validation));
  assert.equal(validation.data.state, "validated");
  assert.equal(validation.data.rows[0].preview.total, "1180.00");
  assert.equal(validation.data.rows[0].preview.commission, undefined);
  assert.equal((await api("GET", `/imports/${imported}/rows`)).data.total, 1);
  assert.equal((await api("POST", `/imports/${imported}/apply`, "otherBuyer", { validation_hash: validation.data.validation_hash })).status, 404);
  const concurrent = await Promise.all([1,2].map(() => api("POST", `/imports/${imported}/apply`, "buyer", { validation_hash: validation.data.validation_hash })));
  const applied = concurrent[0];
  assert.equal(applied.status, 200, JSON.stringify(applied));
  assert.deepEqual(concurrent[1].data, applied.data);
  assert.deepEqual((await api("POST", `/imports/${imported}/apply`, "buyer", { validation_hash: validation.data.validation_hash })).data, applied.data);
  assert.equal((await api("POST", `/imports/${imported}/cancel`)).error.code, "IMPORT_APPLIED");
  const invalid = await api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order",
    csv: csv + `"${product}","1","{""material"":""kraft"",""size"":""small""}"\n` });
  const errors = await api("POST", `/imports/${invalid.data.id}/validate`);
  assert.equal(errors.data.state, "invalid");
  assert.ok(errors.data.rows.some((row: { valid: boolean }) => !row.valid));
  assert.equal((await api("POST", `/imports/${invalid.data.id}/apply`, "buyer", { validation_hash: errors.data.validation_hash })).status, 409);
});
test("catalogue and tier CSV use manual validation, immutable preview and whole-import rollback", async () => {
  const category = await api("GET", `/categories/${access.categories.packaging}`, "");
  const sku = `CSV-${randomUUID()}`;
  const product = { category_id: access.categories.packaging, schema_id: category.data.schema.id, name: "CSV catalogue product",
    tax_bps: 1800, allowed_options: { material: ["kraft"], size: ["small"] } };
  const uploaded = await api("POST", "/imports", "supplier", { company_id: access.companies.supplier, type: "catalogue",
    csv: exportCsv([{ sku, product: JSON.stringify(product) }], ["sku","product"]) });
  const valid = await api("POST", `/imports/${uploaded.data.id}/validate`, "supplier");
  assert.equal(valid.status, 200, JSON.stringify(valid));
  assert.equal(valid.data.state, "validated");
  const before = await dbWork(db => db.query("SELECT id FROM market.products WHERE supplier_id=$1 AND sku=$2", [access.companies.supplier, sku]));
  assert.equal(before.rows.length, 0);
  const applied = await api("POST", `/imports/${uploaded.data.id}/apply`, "supplier", { validation_hash: valid.data.validation_hash });
  assert.equal(applied.status, 200, JSON.stringify(applied));
  const tiers = await api("POST", "/imports", "supplier", { company_id: access.companies.supplier, type: "price_tiers",
    csv: exportCsv([{ sku, min_quantity: "100", unit_price: "10" }, { sku, min_quantity: "500", unit_price: "9" }], ["sku","min_quantity","unit_price"]) });
  const preview = await api("POST", `/imports/${tiers.data.id}/validate`, "supplier");
  assert.equal(preview.data.state, "validated", JSON.stringify(preview));
  assert.equal((await api("POST", `/imports/${tiers.data.id}/apply`, "supplier", { validation_hash: preview.data.validation_hash })).status, 200);
  const foreign = await api("POST", "/imports", "otherSupplier", { company_id: access.companies.otherSupplier, type: "price_tiers",
    csv: exportCsv([{ sku, min_quantity: "100", unit_price: "1" }], ["sku","min_quantity","unit_price"]) });
  assert.equal((await api("POST", `/imports/${foreign.data.id}/validate`, "otherSupplier")).data.state, "invalid");
});
test("stale buyer price preview refuses CSV apply without partial cart mutation", async () => {
  const product = await app.product();
  const created = await api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order",
    csv: exportCsv([{ product_id: product, quantity: "100", configuration: '{"material":"kraft","size":"small"}' }], ["product_id","quantity","configuration"]) });
  const preview = await api("POST", `/imports/${created.data.id}/validate`);
  await api("PUT", `/supplier/products/${product}/tiers`, "supplier", { tiers: [{ min_quantity: "100", unit_price: "12" }] });
  assert.equal((await api("POST", `/imports/${created.data.id}/apply`, "buyer", { validation_hash: preview.data.validation_hash })).error.code, "IMPORT_CHANGED");
});
test("report metrics reconcile against fixture orders and supplier exports stay isolated", async () => {
  const from = new Date().toISOString();
  const paid = await app.fund((await app.buy(await app.product())).id);
  assert.equal(paid.status, 200);
  const report = await api("GET", `/admin/reports/overview?date_from=${encodeURIComponent(from)}`, "admin");
  assert.equal(report.status, 200, JSON.stringify(report));
  assert.equal(Number(report.data.gmv), 1000);
  assert.equal(Number(report.data.commission), 100);
  assert.equal((await api("GET", `/supplier/reports/overview?company_id=${access.companies.supplier}`, "supplier")).status, 200);
  assert.equal((await api("GET", `/supplier/reports/overview?company_id=${access.companies.otherSupplier}`, "supplier")).status, 404);
  assert.equal((await api("GET", "/admin/reports/categories", "admin")).status, 200);
  for (const path of ["/admin/dashboard", `/supplier/dashboard?company_id=${access.companies.supplier}`]) {
    assert.equal((await api("GET", path, path.startsWith("/admin") ? "admin" : "supplier")).status, 200);
  }
  const response = await app.handle(new Request(`http://localhost/api/v1/supplier/exports/settlements?company_id=${access.companies.supplier}&date_from=${encodeURIComponent(from)}`, {
    headers: { authorization: `Bearer ${access.tokens.supplier}` },
  }));
  assert.equal(response.status, 200, await response.clone().text());
  assert.ok(!(await response.text()).includes(access.companies.otherSupplier));
});

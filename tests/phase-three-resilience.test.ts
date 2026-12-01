import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { readConfig } from "../src/server/config.ts";
import { createPool, transaction } from "../src/server/database.ts";
import type { Context } from "../src/server/http/router.ts";
import { claimJob, runClaimedJob, consumeEvents } from "../src/server/jobs/worker.ts";
import { renderPdf } from "../src/server/documents/pdf.ts";
import { documentStorage } from "../src/server/documents/storage.ts";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { ownerDb, access } from "./helpers.ts";
import { exportCsv } from "../src/server/imports/csv.ts";

const app = phaseTwoApp();
const config = readConfig();
const pool = createPool(config);
const placeholder = await pool.connect();
let clock = new Date();
const ctx: Context = {
  db: placeholder, actor: null, config: { ...config, clock: () => clock },
  request: new Request("http://localhost"), params: {}, query: {},
  body: async () => { throw new Error("No request body in worker unit context."); },
  afterCommit: () => { throw new Error("Unexpected nested post-commit call."); },
  withTransaction: work => transaction(pool, null, work),
};
after(async () => { placeholder.release(); await pool.end(); await app.close(); });
async function owner<T>(work: (db: ReturnType<typeof ownerDb>) => Promise<T>) {
  const db = ownerDb(); await db.connect();
  try { return await work(db); } finally { await db.end(); }
}
async function isolate() {
  clock = new Date();
  await owner(db => db.query("UPDATE market.background_jobs SET run_at='2099-01-01' WHERE state='pending'"));
}
async function documentFixture() {
  const checkout = await app.buy(await app.product());
  const doc = await app.api("POST", `/checkouts/${checkout.id}/proforma`);
  assert.equal(doc.status, 200);
  clock = new Date(Date.now() + 1000);
  return doc.data.id as string;
}

test("PDF text handles rupee/Devanagari and long text across multiple pages", async () => {
  const pdf = await renderPdf(["INR ₹ 100.00", "भारत व्यापार", ...Array.from({ length: 70 }, (_, i) => `Specification ${i}: ${"long material description ".repeat(6)}`)], new Date("2026-01-01"));
  await mkdir(".local/pdf-tests", { recursive: true });
  const filename = `.local/pdf-tests/unicode-${randomUUID()}.pdf`;
  const { writeFile } = await import("node:fs/promises");
  await writeFile(filename, pdf);
  const { stdout } = await promisify(execFile)("pdftotext", [filename, "-"]);
  assert.match(stdout, /₹/);
  assert.match(stdout, /भारत/);
  assert.match(stdout, /Specification 69/);
  assert.ok(stdout.split("\f").length > 2);
  await assert.rejects(renderPdf(["Unsupported emoji 😀"], new Date()), { code: "UNSUPPORTED_GLYPH" });
});
test("lease reclamation prevents a stale worker from marking another worker's job complete", async () => {
  await isolate();
  const docId = await documentFixture();
  const first = await claimJob(ctx);
  assert.ok(first);
  assert.equal(first.entity_id, docId);
  clock = new Date(clock.getTime() + 121000);
  const second = await claimJob(ctx);
  assert.ok(second);
  assert.equal(second.id, first.id);
  assert.notEqual(second.lease_token, first.lease_token);
  const complete = await runClaimedJob(ctx, second);
  assert.equal(complete.state, "completed");
  const stale = await runClaimedJob(ctx, first);
  assert.equal(stale.error_code, "LEASE_LOST");
  const download = await app.handle(new Request(`http://localhost/api/v1/documents/${docId}/download`, {
    headers: { authorization: `Bearer ${access.tokens.buyer}` },
  }));
  assert.equal(download.status, 200, "A late stale attempt must not overwrite the completed PDF.");
  const stored = await owner(db => db.query("SELECT state,attempts FROM market.background_jobs WHERE id=$1", [first.id]));
  assert.equal(stored.rows[0].state, "completed");
  assert.equal(stored.rows[0].attempts, 2);
});
test("two workers cannot claim the same pending job", async () => {
  await isolate();
  const documentId = await documentFixture();
  const claims = await Promise.all([claimJob(ctx), claimJob(ctx)]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(claims.find(Boolean)!.entity_id, documentId);
  await runClaimedJob(ctx, claims.find(Boolean)!);
});
test("document failure retries with backoff and preserves identity until explicit admin retry", async () => {
  await isolate();
  const docId = await documentFixture();
  const root = ctx.config.storagePath;
  // A path underneath an existing regular file reliably fails directory creation.
  const sentinel = join(root, `not-a-directory-${randomUUID()}`);
  const { writeFile } = await import("node:fs/promises");
  await mkdir(root, { recursive: true });
  await writeFile(sentinel, "fixture");
  ctx.config.storagePath = sentinel;
  try {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const job = await claimJob(ctx);
      assert.ok(job);
      assert.equal(job.entity_id, docId);
      const failed = await runClaimedJob(ctx, job);
      assert.equal(failed.state, "retry_or_failed");
      assert.equal(await claimJob(ctx), null, "Backoff must stop immediate reclaims.");
      clock = new Date(clock.getTime() + 10000);
    }
    const state = await owner(db => db.query("SELECT state FROM market.background_jobs WHERE entity_id=$1", [docId]));
    assert.equal(state.rows[0].state, "failed");
  } finally { ctx.config.storagePath = root; await unlink(sentinel); }
  assert.equal((await app.api("POST", `/admin/documents/${docId}/retry`, "buyer")).status, 403);
  const retried = await app.api("POST", `/admin/documents/${docId}/retry`, "admin");
  assert.equal(retried.status, 200);
  clock = new Date(Date.now() + 1000);
  const job = await claimJob(ctx);
  assert.ok(job);
  assert.equal(job.entity_id, docId);
  assert.equal((await runClaimedJob(ctx, job)).state, "completed");
});
test("exhausted crashed leases become failed records rather than permanent running jobs", async () => {
  await isolate();
  const docId = await documentFixture();
  await owner(db => db.query("UPDATE market.background_jobs SET state='running',attempts=3,lease_token=$2,lease_until='2020-01-01' WHERE entity_id=$1", [docId, randomUUID()]));
  await claimJob(ctx);
  const result = await owner(db => db.query("SELECT state,error_code FROM market.documents WHERE id=$1", [docId]));
  assert.equal(result.rows[0].state, "failed");
  assert.equal(result.rows[0].error_code, "LEASE_EXHAUSTED");
});
test("missing document bytes report failure and are regenerable without a new invoice identity", async () => {
  await isolate();
  const docId = await documentFixture();
  const job = await claimJob(ctx);
  assert.ok(job);
  await runClaimedJob(ctx, job);
  const doc = (await owner(db => db.query("SELECT * FROM market.documents WHERE id=$1", [docId]))).rows[0];
  const actual = join(config.storagePath, "documents", doc.object_key);
  assert.ok((await readFile(actual)).length > 100);
  await unlink(actual);
  const response = await app.handle(new Request(`http://localhost/api/v1/documents/${docId}/download`, { headers: { authorization: `Bearer ${access.tokens.buyer}` } }));
  assert.equal(response.status, 503);
  assert.equal((await owner(db => db.query("SELECT state FROM market.documents WHERE id=$1", [docId]))).rows[0].state, "failed");
  const retry = await app.api("POST", `/admin/documents/${docId}/retry`, "admin");
  assert.equal(retry.status, 200);
  clock = new Date(Date.now() + 1000);
  const retryJob = await claimJob(ctx);
  assert.ok(retryJob);
  await runClaimedJob(ctx, retryJob);
  assert.equal((await owner(db => db.query("SELECT series_number FROM market.documents WHERE id=$1", [docId]))).rows[0].series_number, doc.series_number);
});
test("event consumer is idempotent and notification records never claim sent email", async () => {
  const product = await app.product();
  const draft = await app.api("POST", "/rfqs", "buyer", { buyer_id: access.companies.buyer, supplier_id: access.companies.supplier,
    specs: "Notification fixture", deadline: new Date(Date.now() + 86400000).toISOString(), items: [app.line(product)] });
  await app.api("POST", `/rfqs/${draft.data.id}/submit`);
  // Consume the target event directly by prioritising its timestamp in this
  // isolated test database; immutable payload/identity are left unchanged.
  await owner(db => db.query("UPDATE market.domain_events SET created_at='2000-01-01' WHERE entity_id=$1", [draft.data.id]));
  await consumeEvents(ctx, 25);
  await consumeEvents(ctx, 25);
  const notifications = await owner(db => db.query(`SELECT n.* FROM market.notification_outbox n JOIN market.domain_events e ON e.id=n.event_id WHERE e.entity_id=$1`, [draft.data.id]));
  assert.equal(notifications.rows.length, 1);
  await isolate();
  await owner(db => db.query("UPDATE market.background_jobs SET run_at=now() WHERE kind='notification' AND entity_id=$1", [notifications.rows[0].id]));
  clock = new Date(Date.now() + 1000);
  const job = await claimJob(ctx);
  assert.ok(job);
  assert.equal(job.kind, "notification");
  assert.equal((await runClaimedJob(ctx, job)).state, "completed");
  const row = (await owner(db => db.query("SELECT * FROM market.notification_outbox WHERE id=$1", [notifications.rows[0].id]))).rows[0];
  assert.equal(row.state, "recorded");
  assert.match(row.body, /not delivered/);
});
test("mixed valid and invalid catalogue rows never partially create products", async () => {
  const category = await app.api("GET", `/categories/${access.categories.packaging}`, "");
  const sku = `ATOMIC-${randomUUID()}`;
  const product = { name: "Valid row", category_id: access.categories.packaging, schema_id: category.data.schema.id,
    tax_bps: 0, allowed_options: { material: ["kraft"], size: ["small"] } };
  const csv = exportCsv([{ sku, product: JSON.stringify(product) }, { sku: `${sku}-bad`, product: '{"name":"Missing fields"}' }], ["sku","product"]);
  const uploaded = await app.api("POST", "/imports", "supplier", { company_id: access.companies.supplier, type: "catalogue", csv });
  const preview = await app.api("POST", `/imports/${uploaded.data.id}/validate`, "supplier");
  assert.equal(preview.data.state, "invalid");
  const apply = await app.api("POST", `/imports/${uploaded.data.id}/apply`, "supplier", { validation_hash: preview.data.validation_hash });
  assert.equal(apply.status, 409);
  assert.equal((await owner(db => db.query("SELECT id FROM market.products WHERE sku=$1", [sku]))).rows.length, 0);
});
test("generated storage rejects traversal and production local storage", async () => {
  await assert.rejects(documentStorage(config).get("../private.pdf"), { code: "INVALID_OBJECT_KEY" });
  await assert.rejects(documentStorage({ ...config, environment: "production" }).get(`orders/${randomUUID()}/v1/test.pdf`), { code: "STORAGE_NOT_CONNECTED" });
});

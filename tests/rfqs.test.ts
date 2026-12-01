import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access, ownerDb } from "./helpers.ts";

const app = phaseTwoApp();
after(async () => app.close());
const { api } = app;

async function createRfq(buyer = "buyer") {
  const product = await app.product();
  const created = await api("POST", "/rfqs", buyer, {
    buyer_id: access.companies[buyer], supplier_id: access.companies.supplier,
    specs: "Custom bulk requirements", target_price: "8.5",
    deadline: new Date(app.now().getTime() + 6 * 86400000).toISOString(), items: [app.line(product)],
  });
  assert.equal(created.status, 200, JSON.stringify(created));
  return { rfq: created.data, product };
}
async function offer(rfqId: string, productId: string, price = "8", expires_at?: string, key?: string) {
  return api("POST", `/rfqs/${rfqId}/offers`, "supplier", {
    items: [{ ...app.line(productId), unit_price: price }], message: `Price ${price} per unit`,
    ...(expires_at ? { expires_at } : {}),
  }, key);
}

test("draft RFQs are private, editable and submitted only by verified buyers", async () => {
  const { rfq } = await createRfq();
  assert.equal((await api("GET", `/rfqs/${rfq.id}`, "supplier")).status, 404);
  assert.equal((await api("PATCH", `/rfqs/${rfq.id}`, "buyer", { specs: "Revised draft specifications" })).status, 200);
  assert.equal((await api("GET", `/rfqs?company_id=${access.companies.buyer}`)).status, 200);
  assert.equal((await api("POST", `/rfqs/${rfq.id}/submit`)).status, 200);
  assert.equal((await api("GET", `/rfqs/${rfq.id}`, "supplier")).status, 200);
  assert.equal((await api("PATCH", `/rfqs/${rfq.id}`, "buyer", { specs: "Unsafe rewrite" })).error.code, "RFQ_STATE");
  const unverified = await createRfq("unverifiedBuyer");
  assert.equal((await api("POST", `/rfqs/${unverified.rfq.id}/submit`, "unverifiedBuyer")).error.code, "VERIFICATION_REQUIRED");
});
test("RFQ offers retain immutable versions and buyer revisions invalidate old acceptance", async () => {
  const { rfq, product } = await createRfq();
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const first = await offer(rfq.id, product);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.data.version, 1);
  const publicOffer = await api("GET", `/offers/${first.data.id}`);
  assert.equal(publicOffer.data.snapshot.commission, undefined);
  assert.equal((await api("POST", `/rfqs/${rfq.id}/change-requests`, "buyer", { message: "Please reduce the unit price" })).status, 200);
  assert.equal((await api("POST", `/offers/${first.data.id}/accept`)).error.code, "STALE_OFFER");
  const second = await offer(rfq.id, product, "7.5");
  assert.equal(second.status, 200, JSON.stringify(second));
  assert.equal(second.data.version, 2);
  assert.equal((await api("POST", `/offers/${first.data.id}/accept`)).error.code, "STALE_OFFER");
  const accepted = await api("POST", `/offers/${second.data.id}/accept`);
  assert.equal(accepted.status, 200, JSON.stringify(accepted));
  assert.equal(accepted.data.accepted_by, access.ids.buyer);
  assert.equal(accepted.data.offer_id, second.data.id);
  const checkout = await api("POST", "/checkouts", "buyer", { acceptance_id: accepted.data.id, address_id: await app.address() });
  assert.equal(checkout.status, 200, JSON.stringify(checkout));
  assert.equal(checkout.data.snapshot.items[0].unit_price, "7.5000");
  const paid = await app.fund(checkout.data.id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const order = await api("GET", `/orders/${paid.data.order_id}`);
  assert.equal(order.data.snapshot.total, "885.00");
  assert.equal((await api("GET", `/rfqs/${rfq.id}/offers`)).data.items[0].snapshot.items[0].unit_price, "8.0000");
});
test("negotiation thread validates parent RFQ, records revisions and paginates", async () => {
  const first = await createRfq();
  const other = await createRfq();
  await api("POST", `/rfqs/${first.rfq.id}/submit`);
  await api("POST", `/rfqs/${other.rfq.id}/submit`);
  const message = await api("POST", `/rfqs/${first.rfq.id}/messages`, "buyer", { message: "Can you confirm lead time?" });
  assert.equal(message.status, 200);
  assert.equal((await api("POST", `/rfqs/${first.rfq.id}/messages`, "supplier", { message: "Seven days", parent_id: message.data.id })).status, 200);
  assert.equal((await api("POST", `/rfqs/${other.rfq.id}/messages`, "supplier", { message: "Wrong parent", parent_id: message.data.id })).status, 404);
  assert.equal((await api("GET", `/rfqs/${first.rfq.id}/messages?limit=1`)).data.total, 2);
  assert.equal((await api("POST", `/rfqs/${other.rfq.id}/close`)).status, 200);
  assert.equal((await api("POST", `/rfqs/${other.rfq.id}/messages`, "buyer", { message: "Too late" })).error.code, "RFQ_STATE");
});
test("offer creation is idempotent and rejects competitor products and invalid expiry", async () => {
  const { rfq, product } = await createRfq();
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const key = randomUUID();
  const first = await offer(rfq.id, product, "8", undefined, key);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal((await offer(rfq.id, product, "8", undefined, key)).data.id, first.data.id);
  assert.equal((await offer(rfq.id, product, "9", undefined, key)).error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await offer(rfq.id, product, "8", new Date(app.now().getTime() + 8 * 86400000).toISOString())).error.code, "OFFER_EXPIRY");
  const other = await app.product({ supplier: "otherSupplier" });
  assert.equal((await api("POST", `/rfqs/${rfq.id}/offers`, "supplier", {
    items: [{ ...app.line(other), unit_price: "1" }], message: "Wrong supplier",
  })).error.code, "OFFER_PRODUCTS");
  assert.equal((await api("GET", `/rfqs/${rfq.id}`, "otherSupplier")).status, 404);
});
test("counter-offer and acceptance race cannot accept a superseded version", async () => {
  const { rfq, product } = await createRfq();
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const first = await offer(rfq.id, product);
  const [accepted, counter] = await Promise.all([
    api("POST", `/offers/${first.data.id}/accept`),
    offer(rfq.id, product, "7"),
  ]);
  assert.ok((accepted.status === 200 && counter.status === 409) || (accepted.status === 409 && counter.status === 200),
    JSON.stringify({ accepted, counter }));
});
test("offer expiry is checked using the server clock", async () => {
  const previous = app.now();
  const { rfq, product } = await createRfq();
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const proposed = await offer(rfq.id, product, "8", new Date(app.now().getTime() + 1000).toISOString());
  assert.equal(proposed.status, 200);
  try {
    app.advance(1001);
    assert.equal((await api("POST", `/offers/${proposed.data.id}/accept`)).error.code, "OFFER_EXPIRED");
  } finally { app.setTime(previous); }
});
test("assigned suppliers may download RFQ attachments but not delete them or read other buyer files", async () => {
  const { rfq } = await createRfq();
  const bytes = Buffer.from("%PDF-1.7 RFQ custom specification");
  const intent = await api("POST", "/files/uploads", "buyer", { company_id: access.companies.buyer,
    filename: "specs.pdf", purpose: "rfq", mime_type: "application/pdf", size: bytes.length });
  const fileId = intent.data.id;
  const uploaded = await app.handle(new Request(`http://localhost/api/v1/files/${fileId}/content`, {
    method: "PUT", headers: { authorization: `Bearer ${access.tokens.buyer}`, "content-type": "application/pdf" }, body: bytes,
  }));
  assert.equal(uploaded.status, 200);
  await api("POST", `/files/${fileId}/confirm`);
  assert.equal((await api("PATCH", `/rfqs/${rfq.id}`, "buyer", { file_ids: [fileId] })).status, 200);
  assert.equal((await api("PATCH", `/rfqs/${rfq.id}`, "buyer", { file_ids: [] })).status, 200);
  assert.equal((await api("GET", `/rfqs/${rfq.id}`)).data.attachments.length, 0);
  assert.equal((await api("PATCH", `/rfqs/${rfq.id}`, "buyer", { file_ids: [fileId] })).status, 200);
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const download = await app.handle(new Request(`http://localhost/api/v1/files/${fileId}/download`, { headers: { authorization: `Bearer ${access.tokens.supplier}` } }));
  assert.equal(download.status, 200, await download.text());
  assert.equal((await api("DELETE", `/files/${fileId}`)).error.code, "FILE_IN_USE");
  assert.equal((await api("GET", `/files/${fileId}/download`, "otherSupplier")).status, 404);
});
test("database rejects rewriting offer snapshots and accepted identities", async () => {
  const { rfq, product } = await createRfq();
  await api("POST", `/rfqs/${rfq.id}/submit`);
  const proposed = await offer(rfq.id, product);
  const accepted = await api("POST", `/offers/${proposed.data.id}/accept`);
  const checked = await api("POST", "/checkouts", "buyer", { acceptance_id: accepted.data.id, address_id: await app.address() });
  assert.equal(checked.status, 200);
  const db = ownerDb(); await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SET LOCAL ROLE pt_market_app");
    await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: access.ids.supplier })]);
    await assert.rejects(db.query("UPDATE market.offer_versions SET snapshot='{}' WHERE id=$1", [proposed.data.id]), { code: "42501" });
    await db.query("ROLLBACK");
    await db.query("BEGIN");
    await assert.rejects(db.query("UPDATE market.checkouts SET snapshot='{}' WHERE id=$1", [checked.data.id]), { code: "23514" });
    await db.query("ROLLBACK");
  } finally { await db.end(); }
});

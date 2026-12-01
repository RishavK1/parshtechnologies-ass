import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, ownerDb } from "./helpers.ts";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { signature } from "../src/server/payments/provider.ts";

const app = phaseTwoApp();
after(async () => app.close());
const { api } = app;

test("saved lists contain products/suppliers, isolate buyers and remove safely", async () => {
  const created = await api("POST", "/saved-lists", "buyer", { buyer_id: access.companies.buyer, name: "Repeat purchases" });
  assert.equal(created.status, 200, JSON.stringify(created));
  const listId = created.data.id;
  const item = await api("POST", `/saved-lists/${listId}/items`, "buyer", { product_id: access.products.supplier });
  assert.equal(item.status, 200, JSON.stringify(item));
  assert.equal((await api("POST", `/saved-lists/${listId}/items`, "buyer", { supplier_id: access.companies.supplier })).status, 200);
  assert.equal((await api("GET", `/saved-lists/${listId}`, "otherBuyer")).status, 404);
  assert.equal((await api("GET", `/saved-lists?company_id=${access.companies.buyer}`)).status, 200);
  assert.equal((await api("PATCH", `/saved-lists/${listId}`, "buyer", { name: "Renamed list" })).status, 200);
  assert.equal((await api("DELETE", `/saved-lists/${listId}/items/${item.data.id}`)).status, 200);
  assert.equal((await api("DELETE", `/saved-lists/${listId}`)).status, 200);
});
test("cart configuration, validation and quick order report row errors without silent application", async () => {
  const product = await app.product();
  const created = await api("POST", "/cart/items", "buyer", { buyer_id: access.companies.buyer, ...app.line(product) });
  assert.equal(created.status, 200, JSON.stringify(created));
  const item = created.data.id;
  assert.equal((await api("GET", `/cart?company_id=${access.companies.buyer}`)).status, 200);
  assert.equal((await api("PATCH", `/cart/items/${item}`, "otherBuyer", { quantity: "200" })).status, 404);
  assert.equal((await api("PATCH", `/cart/items/${item}`, "buyer", { quantity: "200" })).status, 200);
  const validation = await api("POST", "/cart/validate", "buyer", { buyer_id: access.companies.buyer });
  assert.equal(validation.data.items.find((row: { item_id: string }) => row.item_id === item).valid, true);
  const ambiguous = await api("POST", "/cart/quick-order/preview", "buyer", {
    buyer_id: access.companies.buyer, text: "BOX-001 100\nUNKNOWN 10\nBOX-001 invalid", configuration: { material: "kraft", size: "small" },
  });
  assert.equal(ambiguous.status, 200);
  assert.equal(ambiguous.data.rows[0].error.code, "AMBIGUOUS_SKU");
  assert.equal(ambiguous.data.rows.filter((row: { valid: boolean }) => !row.valid).length, 3);
  const valid = await api("POST", "/cart/quick-order/preview", "buyer", {
    buyer_id: access.companies.buyer, supplier_id: access.companies.supplier, text: "BOX-001 100", configuration: { material: "kraft", size: "small" },
  });
  assert.equal(valid.data.valid, true);
  assert.equal((await api("POST", "/cart/quick-order/apply", "buyer", {
    buyer_id: access.companies.buyer, items: [valid.data.rows[0].line],
  })).status, 200);
  assert.equal((await api("DELETE", `/cart/items/${item}`)).status, 200);
});
test("unverified buyers can draft but cannot purchase; members cannot approve without designation", async () => {
  const product = await app.product();
  assert.equal((await api("POST", "/cart/items", "unverifiedBuyer", { buyer_id: access.companies.unverifiedBuyer, ...app.line(product) })).status, 200);
  assert.equal((await api("POST", "/direct-quotations", "unverifiedBuyer", { buyer_id: access.companies.unverifiedBuyer, items: [app.line(product)] })).error.code, "VERIFICATION_REQUIRED");
  assert.equal((await api("POST", "/direct-quotations", "member", { buyer_id: access.companies.buyer, items: [app.line(product)] })).error.code, "APPROVER_REQUIRED");
  const members = await api("GET", `/companies/${access.companies.buyer}/members`);
  const member = members.data.items.find((row: { user_id: string }) => row.user_id === access.ids.member);
  const assigned = await api("POST", `/companies/${access.companies.buyer}/approvers`, "buyer", { member_id: member.id });
  assert.equal(assigned.status, 200);
  try {
    assert.equal((await api("POST", "/direct-quotations", "member", { buyer_id: access.companies.buyer, items: [app.line(product)] })).status, 200);
  } finally {
    await api("DELETE", `/companies/${access.companies.buyer}/approvers/${assigned.data.id}`);
  }
});
test("direct quotation requires idempotency, freezes prices and splits suppliers", async () => {
  const first = await app.product();
  const other = await app.product({ supplier: "otherSupplier" });
  const body = { buyer_id: access.companies.buyer, items: [app.line(first), app.line(other)] };
  assert.equal((await api("POST", "/direct-quotations", "buyer", body, null)).status, 422);
  const key = randomUUID();
  const quote = await api("POST", "/direct-quotations", "buyer", body, key);
  assert.equal(quote.status, 200, JSON.stringify(quote));
  assert.equal(quote.data.quotations.length, 2);
  assert.equal(quote.data.quotations[0].snapshot.commission, undefined);
  assert.deepEqual((await api("POST", "/direct-quotations", "buyer", body, key)).data, quote.data);
  assert.equal((await api("POST", "/direct-quotations", "buyer", { ...body, items: [app.line(first)] }, key)).error.code, "IDEMPOTENCY_CONFLICT");
  await api("PUT", `/supplier/products/${first}/tiers`, "supplier", { tiers: [{ min_quantity: "100", unit_price: "12" }] });
  const original = quote.data.quotations.find((row: { supplier_id: string }) => row.supplier_id === access.companies.supplier);
  assert.equal((await api("GET", `/direct-quotations/${original.id}`)).data.snapshot.items[0].unit_price, "10.0000");
});
test("acceptance and payment gates prevent premature order/document events", async () => {
  const row = await app.buy(await app.product());
  assert.equal(row.state, "pending");
  const db = ownerDb(); await db.connect();
  try {
    assert.equal((await db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id])).rows.length, 0);
    assert.equal((await db.query("SELECT * FROM market.domain_events WHERE kind='documents.requested' AND payload->>'checkout_id'=$1", [row.id])).rows.length, 0);
  } finally { await db.end(); }
  assert.equal((await api("GET", `/checkouts/${row.id}`, "otherBuyer")).status, 404);
});
test("captured callback creates exactly one order; replay/webhook cannot duplicate it", async () => {
  const row = await app.buy(await app.product());
  const paid = await app.fund(row.id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  assert.equal(paid.data.state, "confirmed");
  const orderId = paid.data.order_id;
  assert.equal((await api("POST", "/payments/verify", "buyer", paid.body)).data.order_id, orderId);
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: paid.paymentId, order_id: paid.providerOrder.provider_order_id } } } });
  async function webhook(eventId: string, data = raw) {
    const response = await app.handle(new Request("http://localhost/api/v1/webhooks/razorpay", {
      method: "POST", headers: { "x-razorpay-signature": signature(app.secret, data), "x-razorpay-event-id": eventId }, body: data,
    }));
    return { status: response.status, payload: await response.json() };
  }
  const eventId = randomUUID();
  assert.equal((await webhook(eventId)).payload.data.order_id, orderId);
  assert.equal((await webhook(eventId)).payload.data.replayed, true);
  assert.equal((await webhook(eventId, raw.replace("payment.captured", "payment.failed"))).status, 409);
  const detail = await api("GET", `/orders/${orderId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.snapshot.commission, undefined);
  assert.equal(detail.data.snapshot.items[0].commission, undefined);
  assert.equal((await api("GET", `/orders/${orderId}`, "otherBuyer")).status, 404);
  assert.equal((await api("GET", `/orders/${orderId}`, "otherSupplier")).status, 404);
  const listed = await api("GET", `/orders?buyer_id=${access.companies.buyer}&category_id=${access.categories.packaging}`);
  assert.ok(listed.data.items.some((row: { id: string }) => row.id === orderId));
  assert.ok(listed.data.items.every((row: { snapshot: { commission?: string } }) => row.snapshot.commission === undefined));
});
test("forged callback cannot confirm payment, and authorization/failure does not create an order", async () => {
  const row = await app.buy(await app.product());
  const authorized = await app.fund(row.id, "buyer", "authorized");
  assert.equal(authorized.status, 200, JSON.stringify(authorized));
  assert.equal(authorized.data.order_id, null);
  assert.equal((await api("POST", "/payments/verify", "buyer", { ...authorized.body, signature: "0".repeat(64) })).status, 401);
  assert.equal((await api("POST", "/payments/verify", "otherBuyer", authorized.body)).status, 404);
  app.payment.setPayment(authorized.providerOrder.provider_order_id, authorized.paymentId, "captured");
  const captured = await api("POST", "/payments/verify", "buyer", authorized.body);
  assert.equal(captured.data.state, "confirmed");
  app.payment.setPayment(authorized.providerOrder.provider_order_id, authorized.paymentId, "failed");
  const lateFailure = await api("POST", "/payments/verify", "buyer", authorized.body);
  assert.equal(lateFailure.data.state, "confirmed");
});
test("stock reservations are atomic when two buyers compete for the last stock", async () => {
  const product = await app.product({ stock: "100" });
  const inputs = [];
  for (const buyer of ["buyer", "otherBuyer"]) {
    const quote = await api("POST", "/direct-quotations", buyer, { buyer_id: access.companies[buyer], items: [app.line(product)] });
    const accepted = await api("POST", `/direct-quotations/${quote.data.quotations[0].id}/accept`, buyer);
    inputs.push({ buyer, acceptance_id: accepted.data.id, address_id: await app.address(buyer) });
  }
  const results = await Promise.all(inputs.map(({ buyer, ...body }) => api("POST", "/checkouts", buyer, body)));
  assert.deepEqual(results.map(row => row.status).sort(), [200, 409]);
  assert.equal(results.find(row => row.status === 409)!.error.code, "INSUFFICIENT_STOCK");
});
test("same product configurations share one physical stock reservation", async () => {
  const product = await app.product({ stock: "200" });
  const quote = await api("POST", "/direct-quotations", "buyer", {
    buyer_id: access.companies.buyer, items: [app.line(product, "100", "small"), app.line(product, "100", "large")],
  });
  const accepted = await api("POST", `/direct-quotations/${quote.data.quotations[0].id}/accept`);
  const checked = await api("POST", "/checkouts", "buyer", { acceptance_id: accepted.data.id, address_id: await app.address() });
  assert.equal(checked.status, 200, JSON.stringify(checked));
  const paid = await app.fund(checked.data.id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const stock = await api("GET", `/supplier/products/${product}/inventory`, "supplier");
  assert.equal(stock.data.items[0].quantity, "0.0000");
  assert.equal(stock.data.items[0].reserved, "0.0000");
});
test("unpaid checkout cancellation releases stock and cannot be revived by a late capture", async () => {
  const product = await app.product({ stock: "100" });
  const row = await app.buy(product);
  const started = await app.start(row.id);
  assert.equal((await api("POST", `/checkouts/${row.id}/cancel`)).status, 200);
  const paymentId = `late_cancelled_${randomUUID()}`;
  app.payment.setPayment(started.provider_order_id, paymentId, "captured");
  const paid = await api("POST", "/payments/verify", "buyer", { checkout_id: row.id, order_id: started.provider_order_id,
    payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) });
  assert.equal(paid.status, 200, JSON.stringify(paid));
  assert.equal(paid.data.state, "reconciliation");
  assert.equal(paid.data.order_id, null);
});
test("expired holds release lazily and late capture creates a durable reconciliation", async () => {
  const originalTime = app.now();
  const product = await app.product({ stock: "100" });
  const row = await app.buy(product);
  const started = await app.start(row.id);
  try {
    app.advance(31 * 60 * 1000);
    assert.equal((await api("GET", `/checkouts/${row.id}`)).data.state, "expired");
    const next = await app.buy(product, "otherBuyer");
    assert.equal(next.state, "pending");
    const paymentId = `late_expired_${randomUUID()}`;
    app.payment.setPayment(started.provider_order_id, paymentId, "captured");
    const result = await api("POST", "/payments/verify", "buyer", { checkout_id: row.id, order_id: started.provider_order_id,
      payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.state, "reconciliation");
  } finally { app.setTime(originalTime); }
});
test("credit and bank transfer require admin evidence and exact full amount", async () => {
  const credit = await app.buy(await app.product());
  assert.equal((await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "buyer", { amount: "1180", evidence: "Not authorised" })).status, 403);
  assert.equal((await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "admin", { amount: "1", evidence: "Partial credit" })).error.code, "CREDIT_AMOUNT");
  const approved = await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "admin", { amount: credit.snapshot.total, evidence: "Demo credit agreement approved" });
  assert.equal(approved.status, 200, JSON.stringify(approved));
  assert.equal(approved.data.state, "confirmed");
  const bank = await app.buy(await app.product());
  assert.equal((await api("POST", `/checkouts/${bank.id}/bank-transfer`, "buyer", { reference: "DEMO-TRANSFER-001" })).status, 200);
  const confirmed = await api("POST", `/admin/checkouts/${bank.id}/confirm-bank-transfer`, "admin", { amount: bank.snapshot.total, evidence: "Demo ledger evidence checked" });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed));
  assert.equal(confirmed.data.state, "confirmed");
});
test("zero-total checkout uses explicit no-payment confirmation", async () => {
  const row = await app.buy(await app.product({ price: "0" }));
  assert.equal((await api("POST", `/checkouts/${row.id}/payment`)).error.code, "ZERO_TOTAL");
  const result = await api("POST", `/checkouts/${row.id}/confirm-no-payment`);
  assert.equal(result.status, 200, JSON.stringify(result));
  assert.equal(result.data.state, "confirmed");
  assert.equal((await api("GET", `/orders/${result.data.order_id}`)).data.funding, "no_payment_required");
});
test("fulfilment stages, shipping, disputes, settlement and archive enforce their gates", async () => {
  const paid = await app.fund((await app.buy(await app.product())).id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const order = paid.data.order_id;
  assert.equal((await api("POST", `/orders/${order}/transitions`, "buyer", { state: "packed", reason: "Not allowed" })).status, 403);
  assert.equal((await api("POST", `/orders/${order}/transitions`, "supplier", { state: "shipped", reason: "Skip packed" })).error.code, "INVALID_TRANSITION");
  assert.equal((await api("POST", `/orders/${order}/transitions`, "supplier", { state: "packed", reason: "Packed all items" })).status, 200);
  assert.equal((await api("POST", `/orders/${order}/cancel`, "buyer", { reason: "Too late" })).error.code, "CANCELLATION_STAGE");
  const shipment = await api("POST", `/orders/${order}/shipments`, "supplier", { carrier: "Demo carrier", tracking_reference: "DEMO-1" });
  assert.equal(shipment.status, 200);
  assert.equal((await api("PATCH", `/orders/${order}/shipments/${shipment.data.id}`, "supplier", { carrier: "Demo carrier", tracking_reference: "DEMO-2" })).status, 200);
  for (const state of ["shipped", "delivered"]) assert.equal((await api("POST", `/orders/${order}/transitions`, "supplier", { state, reason: `Marked ${state}` })).status, 200);
  const dispute = await api("POST", `/orders/${order}/disputes`, "buyer", { reason: "Missing package details" });
  assert.equal(dispute.status, 200, JSON.stringify(dispute));
  assert.equal((await api("GET", `/orders/${order}/disputes`)).status, 200);
  assert.equal((await api("GET", `/disputes/${dispute.data.id}`, "otherSupplier")).status, 404);
  assert.equal((await api("POST", `/disputes/${dispute.data.id}/messages`, "supplier", { message: "Checking delivery evidence" })).status, 200);
  assert.equal((await api("GET", `/disputes/${dispute.data.id}`)).status, 200);
  const settlements = await api("GET", "/admin/settlements", "admin");
  const settlement = settlements.data.items.find((row: { order_id: string }) => row.order_id === order);
  // Locate a newer test order even when the seeded test ledger spans many pages.
  let settlementId = settlement?.id;
  if (!settlementId) { const db = ownerDb(); await db.connect(); try { settlementId = (await db.query("SELECT id FROM market.supplier_settlements WHERE order_id=$1", [order])).rows[0].id; } finally { await db.end(); } }
  assert.equal((await api("POST", `/admin/settlements/${settlementId}/confirm-demo`, "admin", { evidence: "Demo only" })).error.code, "SETTLEMENT_HOLD");
  assert.equal((await api("POST", `/admin/disputes/${dispute.data.id}/resolve`, "admin", { resolution: "Evidence reviewed; delivery accepted" })).status, 200);
  const settled = await api("POST", `/admin/settlements/${settlementId}/confirm-demo`, "admin", { evidence: "Demo settlement reconciliation" });
  assert.equal(settled.status, 200, JSON.stringify(settled));
  assert.equal(settled.data.real_transfer, false);
  assert.equal((await api("POST", `/orders/${order}/archive`)).status, 200);
  assert.equal((await api("GET", "/supplier/settlements", "supplier")).status, 200);
  assert.equal((await api("GET", `/orders?status=settled&buyer_id=${access.companies.buyer}`)).status, 200);
});
test("pre-pack cancellation restores stock, voids commission and never pretends to refund", async () => {
  const product = await app.product({ stock: "100" });
  const paid = await app.fund((await app.buy(product)).id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const order = paid.data.order_id;
  const cancelled = await api("POST", `/orders/${order}/cancel`, "buyer", { reason: "Buyer cancelled before packing" });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled));
  assert.equal(cancelled.data.refund_state, "manual_required");
  assert.equal((await api("POST", `/orders/${order}/cancel`, "buyer", { reason: "Retry cancellation" })).data.replayed, true);
  const stock = await api("GET", `/supplier/products/${product}/inventory`, "supplier");
  assert.equal(stock.data.items[0].quantity, "100.0000");
  const cases = await api("GET", "/admin/payment-reconciliations", "admin");
  assert.equal(cases.status, 200);
});
test("reorder uses current prices, a reviewed preview and a fresh draft", async () => {
  const product = await app.product();
  const paid = await app.fund((await app.buy(product)).id);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  const order = paid.data.order_id;
  await api("PUT", `/supplier/products/${product}/tiers`, "supplier", { tiers: [{ min_quantity: "100", unit_price: "12" }] });
  const preview = await api("POST", `/orders/${order}/reorder/preview`);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.items[0].price_changed, true);
  const item = app.line(product, preview.data.items[0].quantity);
  assert.equal((await api("POST", `/orders/${order}/reorder`, "buyer", { items: [item], preview_hash: "0".repeat(64) })).error.code, "REORDER_CHANGED");
  const reordered = await api("POST", `/orders/${order}/reorder`, "buyer", { items: [item], preview_hash: preview.data.preview_hash });
  assert.equal(reordered.status, 200, JSON.stringify(reordered));
  assert.equal(reordered.data.current_pricing, true);
  assert.equal((await api("GET", `/buyer/dashboard?company_id=${access.companies.buyer}`)).status, 200);
});
test("archived products remain in history but fail reorder/cart validation with explicit item errors", async () => {
  const product = await app.product();
  const item = await api("POST", "/cart/items", "buyer", { buyer_id: access.companies.buyer, ...app.line(product) });
  const paid = await app.fund((await app.buy(product)).id);
  assert.equal(paid.status, 200);
  await api("POST", `/supplier/products/${product}/archive`, "supplier");
  const preview = await api("POST", `/orders/${paid.data.order_id}/reorder/preview`);
  assert.equal(preview.status, 200);
  assert.equal(preview.data.items[0].valid, false);
  assert.equal(preview.data.items[0].error.code, "NOT_FOUND");
  const validation = await api("POST", "/cart/validate", "buyer", { buyer_id: access.companies.buyer });
  assert.equal(validation.data.items.find((row: { item_id: string }) => row.item_id === item.data.id).valid, false);
  assert.equal((await api("POST", `/orders/${paid.data.order_id}/reorder`, "buyer", {
    preview_hash: preview.data.preview_hash, items: [app.line(product)],
  })).error.code, "INVALID_REORDER_LINE");
  assert.equal((await api("GET", `/orders/${paid.data.order_id}`)).status, 200);
});

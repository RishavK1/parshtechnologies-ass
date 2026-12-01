import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access, ownerDb } from "./helpers.ts";
import { provider, signature } from "../src/server/payments/provider.ts";

const app = phaseTwoApp();
const { api } = app;
after(async () => app.close());
async function inspect<T>(work: (db: ReturnType<typeof ownerDb>) => Promise<T>) {
  const db = ownerDb(); await db.connect();
  try { return await work(db); } finally { await db.end(); }
}

test("provider timeout retains the attempt, queues reconciliation and retries the same receipt", async () => {
  const row = await app.buy(await app.product());
  const create = app.payment.createOrder;
  let receipt = "";
  app.payment.createOrder = async (...args) => {
    receipt = args[0];
    await create(...args);
    throw new Error("Simulated response lost after provider creation");
  };
  try {
    const failed = await api("POST", `/checkouts/${row.id}/payment`);
    assert.equal(failed.status, 503, JSON.stringify(failed));
    const attempts = await inspect(db => db.query("SELECT * FROM market.payment_attempts WHERE checkout_id=$1", [row.id]));
    assert.equal(attempts.rows.length, 1);
    assert.equal(attempts.rows[0].id, receipt);
    assert.equal(attempts.rows[0].provider_order_id, `pending_${receipt}`);
  } finally { app.payment.createOrder = create; }
  const retried = await app.start(row.id);
  assert.equal(retried.provider_order_id, `local_order_${receipt}`);
  assert.equal((await app.start(row.id)).provider_order_id, retried.provider_order_id);
  const reconciliation = await inspect(db => db.query("SELECT id FROM market.payment_reconciliations WHERE checkout_id=$1", [row.id]));
  assert.equal(reconciliation.rows.length, 1);
  const resolved = await api("POST", `/admin/payment-reconciliations/${reconciliation.rows[0].id}/resolve`, "admin", {
    resolution: "Test provider receipt reconciled; exactly one order identity exists",
  });
  assert.equal(resolved.status, 200);
  assert.equal((await api("POST", `/admin/payment-reconciliations/${reconciliation.rows[0].id}/resolve`, "admin", {
    resolution: "Duplicate resolution is not permitted",
  })).error.code, "ALREADY_RESOLVED");
});
test("wrong provider currency/amount cannot pass a correctly signed browser callback", async () => {
  const row = await app.buy(await app.product());
  const started = await app.start(row.id);
  const paymentId = randomUUID();
  app.payment.setPayment(started.provider_order_id, paymentId, "captured");
  const get = app.payment.getPayment;
  app.payment.getPayment = async (...args) => ({ ...await get(...args), currency: "USD" });
  const body = { checkout_id: row.id, order_id: started.provider_order_id, payment_id: paymentId,
    signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) };
  try { assert.equal((await api("POST", "/payments/verify", "buyer", body)).error.code, "PAYMENT_AMOUNT_MISMATCH"); }
  finally { app.payment.getPayment = get; }
  app.payment.getPayment = async (...args) => ({ ...await get(...args), amount: "1.00" });
  try { assert.equal((await api("POST", "/payments/verify", "buyer", body)).error.code, "PAYMENT_AMOUNT_MISMATCH"); }
  finally { app.payment.getPayment = get; }
  assert.equal((await inspect(db => db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id]))).rows.length, 0);
});
test("failed payment creates no order and cannot manufacture document eligibility", async () => {
  const row = await app.buy(await app.product());
  const failure = await app.fund(row.id, "buyer", "failed");
  assert.equal(failure.status, 200);
  assert.equal(failure.data.order_id, null);
  assert.equal((await inspect(db => db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id]))).rows.length, 0);
});
test("concurrent callback and webhook create one order, one commission and one document event", async () => {
  const row = await app.buy(await app.product());
  const started = await app.start(row.id);
  const paymentId = randomUUID();
  app.payment.setPayment(started.provider_order_id, paymentId, "captured");
  const raw = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: paymentId, order_id: started.provider_order_id } } } });
  const [callback, webhook] = await Promise.all([
    api("POST", "/payments/verify", "buyer", { checkout_id: row.id, order_id: started.provider_order_id,
      payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) }),
    app.handle(new Request("http://localhost/api/v1/webhooks/razorpay", { method: "POST", headers: {
      "x-razorpay-signature": signature(app.secret, raw), "x-razorpay-event-id": randomUUID(),
    }, body: raw })),
  ]);
  assert.equal(callback.status, 200, JSON.stringify(callback));
  assert.equal(webhook.status, 200, await webhook.text());
  await inspect(async db => {
    const orders = await db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id]);
    assert.equal(orders.rows.length, 1);
    const orderId = orders.rows[0].id;
    assert.equal((await db.query("SELECT * FROM market.commission_entries WHERE order_id=$1", [orderId])).rows.length, 1);
    assert.equal((await db.query("SELECT * FROM market.domain_events WHERE entity_id=$1 AND kind='documents.requested'", [orderId])).rows.length, 1);
  });
});
test("additional captured payment is retained for reconciliation, not a second order", async () => {
  const row = await app.buy(await app.product());
  const paid = await app.fund(row.id);
  assert.equal(paid.status, 200);
  const extra = `extra_${randomUUID()}`;
  app.payment.setPayment(paid.providerOrder.provider_order_id, extra, "captured");
  const captured = await api("POST", "/payments/verify", "buyer", { ...paid.body, payment_id: extra,
    signature: signature(app.secret, `${paid.providerOrder.provider_order_id}|${extra}`) });
  assert.equal(captured.status, 200);
  const cases = await inspect(db => db.query("SELECT reason FROM market.payment_reconciliations WHERE checkout_id=$1", [row.id]));
  assert.ok(cases.rows.some(row => row.reason.includes(extra)));
  assert.equal((await inspect(db => db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id]))).rows.length, 1);
});
test("late gateway capture after credit approval does not duplicate the credit-funded order", async () => {
  const row = await app.buy(await app.product());
  const failed = await app.fund(row.id, "buyer", "failed");
  assert.equal(failed.status, 200);
  const credit = await api("POST", `/admin/checkouts/${row.id}/credit-approval`, "admin", {
    amount: row.snapshot.total, evidence: "Credit approved after a known failed gateway payment",
  });
  assert.equal(credit.status, 200, JSON.stringify(credit));
  const paymentId = `late_credit_${randomUUID()}`;
  app.payment.setPayment(failed.providerOrder.provider_order_id, paymentId, "captured");
  const captured = await api("POST", "/payments/verify", "buyer", { ...failed.body, payment_id: paymentId,
    signature: signature(app.secret, `${failed.providerOrder.provider_order_id}|${paymentId}`) });
  assert.equal(captured.status, 200);
  assert.equal(captured.data.state, "reconciliation");
  const orders = await inspect(db => db.query("SELECT id,funding FROM market.orders WHERE checkout_id=$1", [row.id]));
  assert.equal(orders.rows.length, 1);
  assert.equal(orders.rows[0].funding, "credit");
});
test("valid funding received after supplier suspension is reconciled without creating an order", async () => {
  const row = await app.buy(await app.product());
  const started = await app.start(row.id);
  const paymentId = randomUUID();
  app.payment.setPayment(started.provider_order_id, paymentId, "captured");
  await api("PATCH", `/admin/companies/${access.companies.supplier}/status`, "admin", { status: "suspended" });
  try {
    const result = await api("POST", "/payments/verify", "buyer", { checkout_id: row.id, order_id: started.provider_order_id,
      payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) });
    assert.equal(result.status, 200, JSON.stringify(result));
    assert.equal(result.data.state, "reconciliation");
    assert.equal(result.data.order_id, null);
  } finally { await api("PATCH", `/admin/companies/${access.companies.supplier}/status`, "admin", { status: "active" }); }
});
test("unexpired quotation is not a reservation, expired quotation cannot be accepted", async () => {
  const product = await app.product({ stock: "100" });
  const result = await api("POST", "/direct-quotations", "buyer", { buyer_id: access.companies.buyer, items: [app.line(product)] });
  const quote = result.data.quotations[0];
  const stock = await api("GET", `/supplier/products/${product}/inventory`, "supplier");
  assert.equal(stock.data.items[0].reserved, "0.0000");
  const previous = app.now();
  try {
    app.advance(8 * 86400000);
    assert.equal((await api("POST", `/direct-quotations/${quote.id}/accept`)).error.code, "QUOTATION_EXPIRED");
  } finally { app.setTime(previous); }
});
test("different address or unaccepted arbitrary totals cannot change a checkout", async () => {
  const product = await app.product();
  const row = await app.buy(product);
  const acceptance = await inspect(db => db.query("SELECT acceptance_id FROM market.checkouts WHERE id=$1", [row.id]));
  assert.equal((await api("POST", "/checkouts", "buyer", {
    acceptance_id: acceptance.rows[0].acceptance_id, address_id: await app.address(), total: "0",
  })).status, 422);
  assert.equal((await api("POST", "/checkouts", "buyer", {
    acceptance_id: acceptance.rows[0].acceptance_id, address_id: await app.address(),
  })).error.code, "CHECKOUT_ADDRESS_FIXED");
});
test("gateway-pending checkout cannot also be bank/credit confirmed", async () => {
  const row = await app.buy(await app.product());
  await app.start(row.id);
  await api("POST", `/checkouts/${row.id}/bank-transfer`, "buyer", { reference: "DEMO-CONCURRENT-TRANSFER" });
  for (const operation of ["credit-approval", "confirm-bank-transfer"]) {
    assert.equal((await api("POST", `/admin/checkouts/${row.id}/${operation}`, "admin", {
      amount: row.snapshot.total, evidence: "Cannot approve two funding paths concurrently",
    })).error.code, "PAYMENT_IN_PROGRESS");
  }
});
test("zero-total credit/no-payment outputs do not record fabricated gateway receipts", async () => {
  const row = await app.buy(await app.product({ price: "0" }));
  assert.equal((await api("POST", `/admin/checkouts/${row.id}/credit-approval`, "admin", { amount: "0", evidence: "No credit should be necessary" })).error.code, "ZERO_TOTAL");
  const result = await api("POST", `/checkouts/${row.id}/confirm-no-payment`);
  assert.equal(result.status, 200);
  assert.equal((await inspect(db => db.query("SELECT id FROM market.payment_attempts WHERE checkout_id=$1", [row.id]))).rows.length, 0);
  const documentEvent = await inspect(db => db.query("SELECT payload FROM market.domain_events WHERE entity_id=$1 AND kind='documents.requested'", [result.data.order_id]));
  assert.equal(documentEvent.rows[0].payload.types.includes("receipt"), false);
});
test("new checkout can release another buyer's expired hold without freeing the new reservation on late capture", async () => {
  const time = app.now();
  const product = await app.product({ stock: "100" });
  const expired = await app.buy(product);
  const started = await app.start(expired.id);
  try {
    app.advance(31 * 60000);
    const replacement = await app.buy(product, "otherBuyer");
    assert.equal(replacement.state, "pending");
    const paymentId = randomUUID();
    app.payment.setPayment(started.provider_order_id, paymentId, "captured");
    const late = await api("POST", "/payments/verify", "buyer", { checkout_id: expired.id,
      order_id: started.provider_order_id, payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) });
    assert.equal(late.data.state, "reconciliation");
    const stock = await api("GET", `/supplier/products/${product}/inventory`, "supplier");
    assert.equal(stock.data.items[0].quantity, "100.0000");
    assert.equal(stock.data.items[0].reserved, "100.0000");
  } finally { app.setTime(time); }
});
test("capture and checkout cancellation race never oversells or creates a cancelled paid checkout order", async () => {
  const row = await app.buy(await app.product({ stock: "100" }));
  const started = await app.start(row.id);
  const paymentId = randomUUID();
  app.payment.setPayment(started.provider_order_id, paymentId, "captured");
  const [cancelled, paid] = await Promise.all([
    api("POST", `/checkouts/${row.id}/cancel`),
    api("POST", "/payments/verify", "buyer", { checkout_id: row.id, order_id: started.provider_order_id,
      payment_id: paymentId, signature: signature(app.secret, `${started.provider_order_id}|${paymentId}`) }),
  ]);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  assert.ok((cancelled.status === 200 && paid.data.state === "reconciliation") ||
    (cancelled.status === 409 && paid.data.state === "confirmed"), JSON.stringify({ cancelled, paid }));
});
test("business identity and tax details are frozen instead of read from mutable company data", async () => {
  const product = await app.product();
  const original = await api("GET", `/companies/${access.companies.buyer}`);
  await api("PATCH", `/companies/${access.companies.buyer}`, "buyer", { tax_id: "DEMO-ORIGINAL-TAX-ID" });
  try {
    const quote = await api("POST", "/direct-quotations", "buyer", { buyer_id: access.companies.buyer, items: [app.line(product)] });
    assert.equal(quote.status, 200, JSON.stringify(quote));
    const row = quote.data.quotations[0];
    await api("PATCH", `/companies/${access.companies.buyer}`, "buyer", { tax_id: "DEMO-CHANGED-TAX-ID" });
    assert.equal((await api("GET", `/direct-quotations/${row.id}`)).data.snapshot.buyer_business.tax_id, "DEMO-ORIGINAL-TAX-ID");
  } finally { await api("PATCH", `/companies/${access.companies.buyer}`, "buyer", { tax_id: original.data.tax_id }); }
});
test("expired credit is not granted; a late confirmed bank transfer is retained for reconciliation", async () => {
  const time = app.now();
  const credit = await app.buy(await app.product());
  const bank = await app.buy(await app.product());
  await api("POST", `/checkouts/${bank.id}/bank-transfer`, "buyer", { reference: `LATE-${randomUUID()}` });
  try {
    app.advance(31 * 60000);
    const refused = await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "admin", {
      amount: credit.snapshot.total, evidence: "Expired credit must not create an obligation",
    });
    assert.equal(refused.status, 200);
    assert.equal(refused.data.state, "expired");
    assert.equal((await inspect(db => db.query("SELECT * FROM market.credit_approvals WHERE checkout_id=$1", [credit.id]))).rows.length, 0);
    await api("GET", `/checkouts/${bank.id}`);
    const transferred = await api("POST", `/admin/checkouts/${bank.id}/confirm-bank-transfer`, "admin", {
      amount: bank.snapshot.total, evidence: "Late demo transfer evidence retained",
    });
    assert.equal(transferred.status, 200, JSON.stringify(transferred));
    assert.equal(transferred.data.state, "reconciliation");
    assert.equal(transferred.data.order_id, null);
  } finally { app.setTime(time); }
});
test("delivery charges come from the supplier and remain frozen in accepted terms", async () => {
  const product = await app.product();
  const terms = { supplier_id: access.companies.supplier, delivery_fee: "100.00", delivery_tax_bps: 1800 };
  assert.equal((await api("PUT", "/supplier/terms", "buyer", terms)).status, 404);
  assert.equal((await api("PUT", "/supplier/terms", "supplier", terms)).status, 200);
  try {
    assert.equal((await api("GET", `/supplier/terms?company_id=${access.companies.supplier}`, "supplier")).data.delivery_fee, "100.00");
    const row = await app.buy(product);
    assert.equal(row.snapshot.delivery_fee, "100.00");
    assert.equal(row.snapshot.delivery_tax, "18.00");
    assert.equal(row.snapshot.total, "1298.00");
    assert.equal((await api("POST", "/direct-quotations", "buyer", {
      buyer_id: access.companies.buyer, items: [app.line(product)], delivery_fee: "0",
    })).status, 422);
  } finally {
    await api("PUT", "/supplier/terms", "supplier", { ...terms, delivery_fee: "0.00", delivery_tax_bps: 0 });
  }
});
test("signed webhook format/signature and production adapter safeguards fail closed", async () => {
  const bad = await app.handle(new Request("http://localhost/api/v1/webhooks/razorpay", {
    method: "POST", headers: { "x-razorpay-signature": "0".repeat(64), "x-razorpay-event-id": randomUUID() }, body: "{}",
  }));
  assert.equal(bad.status, 401);
  const malformed = "{";
  const response = await app.handle(new Request("http://localhost/api/v1/webhooks/razorpay", {
    method: "POST", headers: { "x-razorpay-signature": signature(app.secret, malformed), "x-razorpay-event-id": randomUUID() }, body: malformed,
  }));
  assert.equal(response.status, 400);
  assert.throws(() => provider({ environment: "production", paymentProvider: app.payment }), { code: "TEST_PAYMENTS_PROHIBITED" });
});

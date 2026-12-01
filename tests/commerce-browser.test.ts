import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createBrowserHandler } from "../src/server/browser/handler.ts";
import { sessionHash } from "../src/server/browser/security.ts";
import { readConfig } from "../src/server/config.ts";
import { createLocalPaymentProvider, signature } from "../src/server/payments/provider.ts";
import { access, ownerDb } from "./helpers.ts";

const config = readConfig();
assert.equal(config.environment, "test");
assert.equal(config.authMode, "local");
for (const connection of [config.databaseUrl, process.env.MIGRATION_DATABASE_URL!]) {
  const url = new URL(connection);
  assert.ok(["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname), "Local isolated database only.");
  assert.equal(url.pathname, "/pt_market_test");
}
const previousKey = process.env.SESSION_ENCRYPTION_KEY;
process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
const secret = "commerce-browser-fixture-only-no-real-payment-secret";
const payment = createLocalPaymentProvider(secret);
// Explicitly exclude any configured real provider: no network money operations.
const app = createBrowserHandler({ ...config, razorpay: undefined, paymentProvider: payment });
const db = ownerDb();
const cookies: Record<string, string> = {};
const sessionHashes: string[] = [];
let productId: string;
const sku = `BROWSER-P2-${randomUUID()}`;
const line = () => ({ product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" } });

async function call(method: string, path: string, actor = "", body?: unknown, key: string | null = randomUUID(), origin = "http://localhost") {
  const response = await app.handle(new Request(`http://localhost/api/browser${path}`, {
    method, headers: {
      origin, "x-pt-browser": "1", "content-type": "application/json",
      ...(cookies[actor] ? { cookie: cookies[actor] } : {}),
      ...(key ? { "idempotency-key": key } : {}),
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  const payload = await response.json();
  return { status: response.status, data: payload.data, error: payload.error, headers: response.headers };
}
function ok<T extends { status: number }>(result: T): T {
  assert.equal(result.status, 200, JSON.stringify(result));
  return result;
}
function privateFieldsAbsent(value: unknown) {
  assert.doesNotMatch(JSON.stringify(value), /"commission"|"commission_bps"|"supplier_payable"|"supplier_merchandise_payable"/);
}
before(async () => {
  await db.connect();
  for (const actor of ["buyer", "otherBuyer", "member", "supplier", "otherSupplier", "admin"]) {
    const session = ok(await call("POST", "/session", "", {
      access_token: access.tokens[actor], refresh_token: "local-browser-fixture-only",
      expires_at: Date.now() / 1000 + 3600,
    }));
    const cookie = session.headers.get("set-cookie")!.split(";")[0];
    cookies[actor] = cookie;
    sessionHashes.push(sessionHash(cookie.slice(cookie.indexOf("=") + 1)));
    assert.ok(!JSON.stringify(session.data).includes(access.tokens[actor]));
  }
  const category = ok(await call("GET", `/categories/${access.categories.packaging}`));
  const created = ok(await call("POST", "/supplier/products", "supplier", {
    supplier_id: access.companies.supplier, category_id: access.categories.packaging,
    schema_id: category.data.schema.id, sku, name: "Browser contract boxes", tax_bps: 1800,
    allowed_options: { material: ["kraft"], size: ["small"] }, inventory_mode: "none",
  }));
  productId = created.data.id;
  ok(await call("PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "100", unit_price: "10" }],
  }));
  ok(await call("POST", `/supplier/products/${productId}/publish`, "supplier"));
});
after(async () => {
  try {
    // Only this file's opaque sessions, never every session belonging to a fixture user.
    if (sessionHashes.length) await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=ANY($1::text[])", [sessionHashes]);
  } finally {
    await db.end();
    await app.close();
    if (previousKey === undefined) delete process.env.SESSION_ENCRYPTION_KEY;
    else process.env.SESSION_ENCRYPTION_KEY = previousKey;
  }
});

async function checkoutJourney() {
  const body = { buyer_id: access.companies.buyer, items: [line()] };
  const quoteKey = randomUUID();
  const quote = ok(await call("POST", "/direct-quotations", "buyer", body, quoteKey));
  assert.deepEqual(ok(await call("POST", "/direct-quotations", "buyer", body, quoteKey)).data, quote.data);
  assert.equal((await call("POST", "/direct-quotations", "buyer",
    { ...body, items: [{ ...line(), quantity: "200" }] }, quoteKey)).status, 409);
  privateFieldsAbsent(quote.data);
  const quotationId = quote.data.quotations[0].id;
  assert.equal((await call("GET", `/direct-quotations/${quotationId}`, "otherBuyer")).status, 404);
  const acceptKey = randomUUID();
  const accepted = ok(await call("POST", `/direct-quotations/${quotationId}/accept`, "buyer", undefined, acceptKey));
  assert.deepEqual(ok(await call("POST", `/direct-quotations/${quotationId}/accept`, "buyer", undefined, acceptKey)).data, accepted.data);
  const acceptancePath = `/commercial-acceptances/${accepted.data.id}`;
  const recovered = ok(await call("GET", acceptancePath, "buyer"));
  assert.equal(recovered.data.id, accepted.data.id);
  assert.equal(recovered.data.buyer_id, access.companies.buyer);
  assert.equal(recovered.data.supplier_id, access.companies.supplier);
  assert.equal(recovered.data.quotation_id, quotationId);
  assert.equal(recovered.data.offer_id, null);
  assert.equal(recovered.data.checkout_id, null);
  assert.equal(recovered.data.expires_at, quote.data.quotations[0].expires_at);
  assert.deepEqual(recovered.data.snapshot, quote.data.quotations[0].snapshot);
  privateFieldsAbsent(recovered.data);
  assert.equal((await call("GET", acceptancePath)).status, 401);
  for (const actor of ["otherBuyer", "otherSupplier"]) {
    assert.equal((await call("GET", acceptancePath, actor)).status, 404);
  }
  const address = ok(await call("POST", `/companies/${access.companies.buyer}/addresses`, "buyer", {
    label: "Browser contract warehouse", line1: "1 Local Test Road", city: "Pune", region: "Maharashtra", postal_code: "411001",
  }));
  const input = { acceptance_id: accepted.data.id, address_id: address.data.id };
  const checkoutKey = randomUUID();
  const checkout = ok(await call("POST", "/checkouts", "buyer", input, checkoutKey));
  assert.deepEqual(ok(await call("POST", "/checkouts", "buyer", input, checkoutKey)).data, checkout.data);
  privateFieldsAbsent(checkout.data);
  const savedAcceptance = ok(await call("GET", acceptancePath, "buyer"));
  assert.equal(savedAcceptance.data.checkout_id, checkout.data.id);
  assert.deepEqual(savedAcceptance.data.snapshot, recovered.data.snapshot);
  for (const [path, expectedId] of [
    ["/direct-quotations", quotationId], ["/checkouts", checkout.data.id],
  ]) {
    const selected = ok(await call("GET", `${path}?company_id=${access.companies.buyer}&limit=100`, "buyer"));
    assert.ok(selected.data.items.some((row: { id: string }) => row.id === expectedId));
    assert.ok(selected.data.items.every((row: { buyer_id: string }) => row.buyer_id === access.companies.buyer));
    privateFieldsAbsent(selected.data);
    // The other buyer can read its own workspace, but cannot see this journey's records.
    const other = ok(await call("GET", `${path}?company_id=${access.companies.otherBuyer}&limit=100`, "otherBuyer"));
    assert.ok(other.data.items.every((row: { buyer_id: string }) => row.buyer_id === access.companies.otherBuyer));
    assert.ok(!other.data.items.some((row: { id: string }) => row.id === expectedId));
    assert.equal((await call("GET", `${path}?company_id=${access.companies.otherBuyer}`, "buyer")).status, 404);
    const supplier = ok(await call("GET", `${path}?company_id=${access.companies.supplier}&limit=100`, "supplier"));
    assert.ok(supplier.data.items.some((row: { id: string }) => row.id === expectedId));
    assert.ok(supplier.data.items.every((row: { supplier_id: string }) => row.supplier_id === access.companies.supplier));
  }
  return checkout.data;
}

test("anonymous browser catalogue and pricing work without leaking commercial fields", async () => {
  assert.ok(ok(await call("GET", "/categories")).data.length > 0);
  const products = ok(await call("GET", `/products?supplier_id=${access.companies.supplier}&q=Browser`));
  assert.ok(products.data.items.some((row: { id: string }) => row.id === productId));
  const product = ok(await call("GET", `/products/${productId}`));
  assert.equal(product.data.sku, sku);
  const preview = ok(await call("POST", "/pricing/preview", "", line()));
  assert.equal(preview.data.currency, "INR");
  assert.equal(preview.data.indicative, true);
  privateFieldsAbsent(preview.data);
  assert.equal(preview.headers.get("cache-control"), "no-store");
  assert.equal((await call("POST", "/pricing/preview", "", line(), null, "http://evil.invalid")).status, 403);
  assert.equal((await call("POST", "/pricing/preview", "", { ...line(), buyer_company_id: access.companies.buyer })).status, 401);
  assert.equal((await call("GET", `/cart?company_id=${access.companies.buyer}`)).status, 401);
});

test("browser buyer cart and quick order validate ownership before quotation checkout journey", async () => {
  const added = ok(await call("POST", "/cart/items", "buyer", { buyer_id: access.companies.buyer, ...line() }));
  const cart = ok(await call("GET", `/cart?company_id=${access.companies.buyer}`, "buyer"));
  assert.ok(cart.data.items.some((row: { id: string }) => row.id === added.data.id));
  assert.equal((await call("PATCH", `/cart/items/${added.data.id}`, "otherBuyer", { quantity: "200" })).status, 404);
  ok(await call("PATCH", `/cart/items/${added.data.id}`, "buyer", { quantity: "200" }));
  const preview = ok(await call("POST", "/cart/quick-order/preview", "buyer", {
    buyer_id: access.companies.buyer, supplier_id: access.companies.supplier,
    text: `${sku} 100\nUNKNOWN-BROWSER-SKU 100`, configuration: line().configuration,
  }));
  assert.equal(preview.data.rows[0].valid, true);
  assert.equal(preview.data.rows[1].valid, false);
  assert.equal(preview.data.valid, false);
  ok(await call("POST", "/cart/quick-order/apply", "buyer", { buyer_id: access.companies.buyer, items: [preview.data.rows[0].line] }));
  const validated = ok(await call("POST", "/cart/validate", "buyer", { buyer_id: access.companies.buyer }));
  // Other suites may leave invalid rows in the shared buyer cart; do not alter them.
  assert.equal(validated.data.items.find((row: { item_id: string }) => row.item_id === added.data.id)?.valid, true);
  assert.equal((await call("POST", "/direct-quotations", "member", { buyer_id: access.companies.buyer, items: [line()] })).status, 403);
  assert.equal((await call("POST", "/direct-quotations", "buyer", { buyer_id: access.companies.buyer, items: [line()] }, null)).status, 422);
  const checkout = await checkoutJourney();
  assert.equal(checkout.state, "pending");
  for (const actor of ["otherBuyer", "otherSupplier"]) {
    assert.equal((await call("GET", `/checkouts/${checkout.id}`, actor)).status, 404);
    assert.equal((await call("POST", `/checkouts/${checkout.id}/payment`, actor)).status, 404);
  }
  assert.equal((await call("POST", `/checkouts/${checkout.id}/payment`, "supplier")).status, 404);
  assert.equal((await call("GET", `/supplier/products/${productId}`, "otherSupplier")).status, 404);
  ok(await call("GET", `/supplier/products?company_id=${access.companies.supplier}`, "supplier"));
  ok(await call("POST", `/checkouts/${checkout.id}/cancel`, "buyer"));
  // This product's cart row belongs to this file, not a shared seeded cart item.
  ok(await call("DELETE", `/cart/items/${added.data.id}`, "buyer"));
});

test("browser local-provider capture verifies signatures and produces one reloadable order", async () => {
  const checkout = await checkoutJourney();
  const started = ok(await call("POST", `/checkouts/${checkout.id}/payment`, "buyer"));
  assert.equal(started.data.mode, "local-test");
  assert.equal(ok(await call("POST", `/checkouts/${checkout.id}/payment`, "buyer")).data.provider_order_id, started.data.provider_order_id);
  const paymentId = `local_browser_pay_${randomUUID()}`;
  payment.setPayment(started.data.provider_order_id, paymentId, "captured");
  const callback = {
    checkout_id: checkout.id, order_id: started.data.provider_order_id, payment_id: paymentId,
    signature: signature(secret, `${started.data.provider_order_id}|${paymentId}`),
  };
  assert.equal((await call("POST", "/payments/verify", "buyer", { ...callback, signature: "0".repeat(64) })).status, 401);
  assert.equal((await call("POST", "/payments/verify", "otherBuyer", callback)).status, 404);
  const paid = ok(await call("POST", "/payments/verify", "buyer", callback));
  assert.equal(paid.data.state, "confirmed");
  assert.equal(ok(await call("POST", "/payments/verify", "buyer", callback)).data.order_id, paid.data.order_id);
  const result = ok(await call("GET", `/checkouts/${checkout.id}`, "buyer"));
  assert.equal(result.data.order_id, paid.data.order_id);
  assert.equal(result.data.payment_state, "captured");
  assert.deepEqual(result.data.snapshot, checkout.snapshot);
  assert.doesNotMatch(JSON.stringify(result.data.payment), /provider_|signature|secret/);
  const order = ok(await call("GET", `/orders/${paid.data.order_id}`, "buyer"));
  privateFieldsAbsent(order.data);
  const orders = ok(await call("GET", `/orders?company_id=${access.companies.buyer}`, "buyer"));
  assert.ok(orders.data.items.some((row: { id: string }) => row.id === paid.data.order_id));
  assert.equal((await call("GET", `/orders/${paid.data.order_id}`, "otherBuyer")).status, 404);
  assert.equal((await call("GET", `/orders?company_id=${access.companies.otherBuyer}`, "buyer")).status, 404);
  assert.equal((await db.query("SELECT count(*)::integer AS count FROM market.orders WHERE checkout_id=$1", [checkout.id])).rows[0].count, 1);
});

test("browser admin funding queue/detail and bank mutations retain role and origin guards", async () => {
  const checkout = await checkoutJourney();
  const queuePath = `/admin/checkouts?buyer_id=${access.companies.buyer}&state=pending&funding=none&limit=100`;
  assert.equal((await call("GET", queuePath)).status, 401);
  for (const actor of ["buyer", "supplier", "otherBuyer"]) {
    assert.equal((await call("GET", queuePath, actor)).status, 403);
    assert.equal((await call("GET", `/admin/checkouts/${checkout.id}`, actor)).status, 403);
    assert.equal((await call("POST", `/admin/checkouts/${checkout.id}/credit-approval`, actor,
      { amount: checkout.snapshot.total, evidence: "Unauthorized browser credit" })).status, 403);
  }
  const queue = ok(await call("GET", queuePath, "admin"));
  assert.ok(queue.data.items.some((row: { id: string }) => row.id === checkout.id));
  const pending = ok(await call("GET", `/admin/checkouts/${checkout.id}`, "admin"));
  assert.equal(pending.data.total, checkout.snapshot.total);
  assert.equal(pending.data.snapshot, undefined);
  ok(await call("POST", `/checkouts/${checkout.id}/bank-transfer`, "buyer", { reference: `LOCAL-BROWSER-${randomUUID()}` }));
  const body = { amount: checkout.snapshot.total, evidence: "Local fixture ledger checked; no real transfer" };
  assert.equal((await call("POST", `/admin/checkouts/${checkout.id}/confirm-bank-transfer`, "admin", body, randomUUID(), "http://evil.invalid")).status, 403);
  const key = randomUUID();
  const confirmed = ok(await call("POST", `/admin/checkouts/${checkout.id}/confirm-bank-transfer`, "admin", body, key));
  assert.deepEqual(ok(await call("POST", `/admin/checkouts/${checkout.id}/confirm-bank-transfer`, "admin", body, key)).data, confirmed.data);
  const detail = ok(await call("GET", `/admin/checkouts/${checkout.id}`, "admin"));
  assert.equal(detail.data.bank_confirmation.evidence, body.evidence);
  assert.equal(detail.data.order_id, confirmed.data.order_id);
  assert.doesNotMatch(JSON.stringify(detail.data), /provider_order_id|provider_payment_id|"payload"|"signature"/);
  assert.equal((await call("GET", "/admin/checkouts?limit=101", "admin")).status, 422);
  assert.equal((await call("POST", "/internal/jobs/run", "admin")).status, 404);
  assert.equal((await call("POST", "/webhooks/razorpay", "admin", {})).status, 404);
});

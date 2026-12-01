import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readConfig } from "../src/server/config.ts";
import { access, ownerDb } from "./helpers.ts";
import { phaseTwoApp } from "./phase-two-helpers.ts";

const config = readConfig();
for (const connection of [config.databaseUrl, process.env.MIGRATION_DATABASE_URL!]) {
  const url = new URL(connection);
  assert.ok(["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname), "Local database only.");
  assert.equal(url.pathname, "/pt_market_test");
}
const app = phaseTwoApp();
const { api } = app;
after(async () => app.close());

function safeStatus(value: Record<string, unknown>) {
  assert.deepEqual(Object.keys(value).sort(), ["amount", "created_at", "currency", "id", "state"]);
}
function noProviderSecrets(value: unknown) {
  assert.doesNotMatch(JSON.stringify(value), /provider_order_id|provider_payment_id|body_hash|signature|provider_creation_started_at|payload|key_secret/);
}

test("funding reads require admin before any record lookup", async () => {
  for (const path of ["/admin/checkouts", `/admin/checkouts/${randomUUID()}`]) {
    assert.equal((await api("GET", path, "")).status, 401);
    for (const actor of ["buyer", "member", "supplier", "otherBuyer"]) {
      assert.equal((await api("GET", path, actor)).status, 403);
    }
  }
  assert.equal((await api("GET", `/admin/checkouts/${randomUUID()}`, "admin")).status, 404);
});

test("funding queue validates filters and bounds pagination", async () => {
  for (const query of ["state=paid", "funding=cash", "company_id=bad", "buyer_id=bad",
    "supplier_id=bad", "page=0", "page=10001", "limit=101", "limit=-1"]) {
    assert.equal((await api("GET", `/admin/checkouts?${query}`, "admin")).status, 422, query);
  }
  assert.equal((await api("GET", "/admin/checkouts/not-a-uuid", "admin")).status, 422);
});

test("funding queue/detail project minimal bank and credit evidence", async () => {
  const product = await app.product({ mode: "none" });
  const bank = await app.buy(product);
  await api("POST", `/checkouts/${bank.id}/bank-transfer`, "buyer", { reference: "P2-CONTRACT-BANK" });
  const pending = await api("GET", `/admin/checkouts/${bank.id}`, "admin");
  assert.equal(pending.status, 200, JSON.stringify(pending));
  assert.equal(pending.data.total, bank.snapshot.total);
  assert.equal(pending.data.currency, "INR");
  assert.equal(pending.data.transfer_reference, "P2-CONTRACT-BANK");
  assert.equal(pending.data.payment, null);
  assert.equal(pending.data.credit_approval, null);
  assert.equal(pending.data.bank_confirmation, null);
  assert.equal(pending.data.snapshot, undefined);
  assert.equal(pending.data.address_snapshot, undefined);
  const confirmed = await api("POST", `/admin/checkouts/${bank.id}/confirm-bank-transfer`, "admin",
    { amount: bank.snapshot.total, evidence: "Ledger checked for contract test" });
  assert.equal(confirmed.status, 200, JSON.stringify(confirmed));
  const detail = await api("GET", `/admin/checkouts/${bank.id}`, "admin");
  assert.equal(detail.data.order_id, confirmed.data.order_id);
  assert.equal(detail.data.bank_confirmation.evidence, "Ledger checked for contract test");
  assert.equal(detail.data.bank_confirmation.approved_by, access.ids.admin);
  assert.deepEqual(Object.keys(detail.data.bank_confirmation).sort(), ["amount", "approved_by", "created_at", "evidence"]);
  noProviderSecrets(detail.data);
  const queue = await api("GET", `/admin/checkouts?company_id=${access.companies.buyer}&buyer_id=${access.companies.buyer}&supplier_id=${access.companies.supplier}&state=confirmed&funding=bank_transfer&limit=1`, "admin");
  assert.equal(queue.status, 200, JSON.stringify(queue));
  assert.equal(queue.data.items.length, 1);
  assert.equal(queue.data.limit, 1);
  assert.ok(queue.data.total >= 1);
  for (const item of queue.data.items) {
    assert.deepEqual(Object.keys(item).sort(), ["buyer_id", "created_at", "currency", "expires_at", "funding",
      "id", "order_id", "payment_state", "state", "supplier_id", "total", "transfer_reference"]);
    assert.equal(item.buyer_id, access.companies.buyer);
    assert.equal(item.state, "confirmed");
    assert.equal(item.funding, "bank_transfer");
    assert.equal(item.snapshot, undefined);
    noProviderSecrets(item);
  }
  const credit = await app.buy(product);
  const approved = await api("POST", `/admin/checkouts/${credit.id}/credit-approval`, "admin",
    { amount: credit.snapshot.total, evidence: "Credit agreement checked" });
  assert.equal(approved.status, 200, JSON.stringify(approved));
  const creditDetail = await api("GET", `/admin/checkouts/${credit.id}`, "admin");
  assert.equal(creditDetail.data.credit_approval.evidence, "Credit agreement checked");
  assert.equal(creditDetail.data.credit_approval.amount, credit.snapshot.total);
  assert.equal(creditDetail.data.bank_confirmation, null);
});

test("checkout result includes safe payment status and confirmed order without changing snapshots", async () => {
  const checkout = await app.buy(await app.product({ mode: "none" }));
  const before = await api("GET", `/checkouts/${checkout.id}`);
  assert.equal(before.data.payment, null);
  assert.equal(before.data.order_id, null);
  assert.equal(before.data.payment_state, null);
  const authorized = await app.fund(checkout.id, "buyer", "authorized");
  assert.equal(authorized.status, 200, JSON.stringify(authorized));
  const pending = await api("GET", `/checkouts/${checkout.id}`);
  assert.equal(pending.data.payment_state, "authorized");
  assert.equal(pending.data.order_id, null);
  safeStatus(pending.data.payment);
  app.payment.setPayment(authorized.providerOrder.provider_order_id, authorized.paymentId, "captured");
  const paid = await api("POST", "/payments/verify", "buyer", authorized.body);
  assert.equal(paid.status, 200, JSON.stringify(paid));
  for (const actor of ["buyer", "supplier", "admin"]) {
    const detail = await api("GET", `/checkouts/${checkout.id}`, actor);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.payment_state, "captured");
    assert.equal(detail.data.order_id, paid.data.order_id);
    safeStatus(detail.data.payment);
    noProviderSecrets(detail.data);
  }
  const after = await api("GET", `/checkouts/${checkout.id}`);
  assert.deepEqual(after.data.snapshot, before.data.snapshot);
  assert.deepEqual(after.data.address_snapshot, before.data.address_snapshot);
  assert.equal(after.data.snapshot.commission, undefined);
  for (const actor of ["otherBuyer", "otherSupplier"]) {
    assert.equal((await api("GET", `/checkouts/${checkout.id}`, actor)).status, 404);
  }
  const admin = await api("GET", `/admin/checkouts/${checkout.id}`, "admin");
  safeStatus(admin.data.payment);
  assert.equal(admin.data.payment_state, "captured");
  noProviderSecrets(admin.data);
});

test("checkout status retains lazy expiry without implying funding", async () => {
  const checkout = await app.buy(await app.product({ mode: "none" }));
  const time = app.now();
  try {
    app.advance(31 * 60 * 1000);
    const detail = await api("GET", `/checkouts/${checkout.id}`);
    assert.equal(detail.data.state, "expired");
    assert.equal(detail.data.order_id, null);
    assert.equal(detail.data.payment_state, null);
  } finally { app.setTime(time); }
});

test("failed payment evidence never implies a confirmed order", async () => {
  const checkout = await app.buy(await app.product({ mode: "none" }));
  assert.equal((await app.fund(checkout.id, "buyer", "failed")).status, 200);
  const detail = await api("GET", `/checkouts/${checkout.id}`);
  assert.equal(detail.data.payment_state, "failed");
  assert.equal(detail.data.state, "pending");
  assert.equal(detail.data.funding, "none");
  assert.equal(detail.data.order_id, null);
  safeStatus(detail.data.payment);
  noProviderSecrets(detail.data);
});

test("selected saved-list buyer aliases are validated and do not widen scope", async () => {
  const own = await api("POST", "/saved-lists", "buyer", { buyer_id: access.companies.buyer, name: "Contract scope" });
  assert.equal(own.status, 200);
  try {
    for (const key of ["company_id", "buyer_id"]) {
      const selected = await api("GET", `/saved-lists?${key}=${access.companies.buyer}`);
      assert.equal(selected.status, 200, JSON.stringify(selected));
      assert.ok(selected.data.items.every((row: { buyer_id: string }) => row.buyer_id === access.companies.buyer));
      assert.equal((await api("GET", `/saved-lists?${key}=${access.companies.otherBuyer}`)).status, 404);
      assert.equal((await api("GET", `/saved-lists?${key}=bad`)).status, 422);
    }
    assert.equal((await api("GET", "/saved-lists")).status, 422);
    assert.equal((await api("GET", `/saved-lists?company_id=${access.companies.buyer}&buyer_id=${access.companies.otherBuyer}`)).status, 422);
    assert.equal((await api("GET", `/saved-lists?company_id=${access.companies.supplier}`, "supplier")).status, 403);
  } finally { await api("DELETE", `/saved-lists/${own.data.id}`); }
});

test("order lists honor active company even for a member of two buyer tenants", async () => {
  const product = await app.product({ mode: "none" });
  const first = await app.buy(product);
  const second = await app.buy(product, "otherBuyer");
  for (const row of [first, second]) {
    assert.equal((await api("POST", `/admin/checkouts/${row.id}/credit-approval`, "admin",
      { amount: row.snapshot.total, evidence: "Scoped order contract fixture" })).status, 200);
  }
  assert.equal((await api("GET", "/orders?company_id=bad")).status, 422);
  assert.equal((await api("GET", `/orders?company_id=${access.companies.otherBuyer}`)).status, 404);
  const db = ownerDb(); await db.connect();
  const membership = randomUUID();
  try {
    await db.query("INSERT INTO market.memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'member')",
      [membership, access.companies.otherBuyer, access.ids.member]);
    for (const company of [access.companies.buyer, access.companies.otherBuyer]) {
      const selected = await api("GET", `/orders?company_id=${company}`, "member");
      assert.equal(selected.status, 200, JSON.stringify(selected));
      assert.ok(selected.data.total >= 1);
      assert.ok(selected.data.items.every((row: { buyer_id: string; snapshot: { commission?: string } }) =>
        row.buyer_id === company && row.snapshot.commission === undefined));
    }
  } finally {
    await db.query("DELETE FROM market.memberships WHERE id=$1", [membership]);
    await db.end();
  }
});

test("RFQ company scope is already required and membership-validated", async () => {
  assert.equal((await api("GET", "/rfqs")).status, 422);
  assert.equal((await api("GET", "/rfqs?company_id=bad")).status, 422);
  assert.equal((await api("GET", `/rfqs?company_id=${access.companies.otherBuyer}`)).status, 404);
  const own = await api("GET", `/rfqs?company_id=${access.companies.buyer}`);
  assert.equal(own.status, 200);
  assert.ok(own.data.items.every((row: { buyer_id: string }) => row.buyer_id === access.companies.buyer));
});

test("trade list reads require one active company and preserve bounded tenant scope", async () => {
  const first = await app.buy(await app.product({ mode: "none" }));
  const second = await app.buy(await app.product({ mode: "none", supplier: "otherSupplier" }), "otherBuyer");
  for (const path of ["/direct-quotations", "/checkouts"]) {
    assert.equal((await api("GET", path)).status, 422);
    assert.equal((await api("GET", `${path}?company_id=invalid`)).status, 422);
    assert.equal((await api("GET", `${path}?company_id=${access.companies.buyer}`, "")).status, 401);
    assert.equal((await api("GET", `${path}?company_id=${access.companies.otherBuyer}`)).status, 404);
    assert.equal((await api("GET", `${path}?company_id=${access.companies.buyer}&limit=101`)).status, 422);
    assert.equal((await api("GET", `${path}?company_id=${access.companies.buyer}&page=0`)).status, 422);
  }
  const db = ownerDb(); await db.connect();
  const membership = randomUUID();
  try {
    await db.query("INSERT INTO market.memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'member')",
      [membership, access.companies.otherBuyer, access.ids.member]);
    for (const [company, expected, excluded] of [
      [access.companies.buyer, first, second], [access.companies.otherBuyer, second, first],
    ] as const) {
      for (const path of ["/direct-quotations", "/checkouts"]) {
        const listed = await api("GET", `${path}?company_id=${company}&limit=100`, "member");
        assert.equal(listed.status, 200, JSON.stringify(listed));
        assert.equal(listed.data.page, 1);
        assert.equal(listed.data.limit, 100);
        const expectedId = path === "/checkouts" ? expected.id : expected.quotation_id;
        const excludedId = path === "/checkouts" ? excluded.id : excluded.quotation_id;
        assert.ok(listed.data.items.some((row: { id: string }) => row.id === expectedId));
        assert.ok(!listed.data.items.some((row: { id: string }) => row.id === excludedId));
        for (const row of listed.data.items) {
          assert.equal(row.buyer_id, company);
          assert.equal(row.snapshot.commission, undefined);
          assert.ok(row.snapshot.items.every((item: { commission?: string }) => item.commission === undefined));
          noProviderSecrets(row);
        }
      }
    }
    for (const path of ["/direct-quotations", "/checkouts"]) {
      const supplier = await api("GET", `${path}?company_id=${access.companies.supplier}&limit=100`, "supplier");
      assert.equal(supplier.status, 200, JSON.stringify(supplier));
      assert.ok(supplier.data.items.every((row: { supplier_id: string }) => row.supplier_id === access.companies.supplier));
      const admin = await api("GET", `${path}?company_id=${access.companies.buyer}&limit=1`, "admin");
      assert.equal(admin.status, 200);
      assert.equal(admin.data.items.length, 1);
    }
  } finally {
    await db.query("DELETE FROM market.memberships WHERE id=$1", [membership]);
    await db.end();
  }
});

test("direct acceptance detail recovers frozen source and existing checkout with party guards", async () => {
  const product = await app.product({ mode: "none" });
  const quoted = await api("POST", "/direct-quotations", "buyer", { buyer_id: access.companies.buyer, items: [app.line(product)] });
  assert.equal(quoted.status, 200, JSON.stringify(quoted));
  const quotation = quoted.data.quotations[0];
  const accepted = await api("POST", `/direct-quotations/${quotation.id}/accept`);
  assert.equal(accepted.status, 200, JSON.stringify(accepted));
  const path = `/commercial-acceptances/${accepted.data.id}`;
  assert.equal((await api("GET", path, "")).status, 401);
  for (const actor of ["otherBuyer", "otherSupplier"]) assert.equal((await api("GET", path, actor)).status, 404);
  assert.equal((await api("GET", "/commercial-acceptances/invalid")).status, 422);
  assert.equal((await api("GET", `/commercial-acceptances/${randomUUID()}`)).status, 404);
  const detail = await api("GET", path);
  assert.equal(detail.status, 200, JSON.stringify(detail));
  assert.deepEqual(Object.keys(detail.data).sort(),
    ["buyer_id", "checkout_id", "expires_at", "id", "offer_id", "quotation_id", "snapshot", "supplier_id"]);
  assert.equal(detail.data.checkout_id, null);
  assert.equal(detail.data.quotation_id, quotation.id);
  assert.equal(detail.data.offer_id, null);
  assert.equal(detail.data.expires_at, quotation.expires_at);
  assert.deepEqual(detail.data.snapshot, quotation.snapshot);
  assert.equal((await api("PUT", `/supplier/products/${product}/tiers`, "supplier",
    { tiers: [{ min_quantity: "100", unit_price: "20" }] })).status, 200);
  assert.deepEqual((await api("GET", path)).data.snapshot, quotation.snapshot);
  const created = await api("POST", "/checkouts", "buyer", { acceptance_id: accepted.data.id, address_id: await app.address() });
  assert.equal(created.status, 200, JSON.stringify(created));
  assert.equal((await api("GET", path)).data.checkout_id, created.data.id);
  for (const actor of ["supplier", "admin"]) {
    const privileged = await api("GET", path, actor);
    assert.equal(privileged.status, 200);
    assert.equal(privileged.data.checkout_id, created.data.id);
    assert.notEqual(privileged.data.snapshot.commission, undefined);
  }
});

test("offer acceptance detail uses accepted immutable version and expiry, not live catalogue terms", async () => {
  const product = await app.product({ mode: "none" });
  const rfq = await api("POST", "/rfqs", "buyer", {
    buyer_id: access.companies.buyer, supplier_id: access.companies.supplier,
    specs: "Acceptance recovery contract", deadline: new Date(app.now().getTime() + 86400000).toISOString(),
    items: [app.line(product)],
  });
  assert.equal(rfq.status, 200, JSON.stringify(rfq));
  assert.equal((await api("POST", `/rfqs/${rfq.data.id}/submit`)).status, 200);
  const expiry = new Date(app.now().getTime() + 60000).toISOString();
  const offered = await api("POST", `/rfqs/${rfq.data.id}/offers`, "supplier", {
    items: [{ ...app.line(product), unit_price: "7.5" }], message: "Frozen negotiated terms", expires_at: expiry,
  });
  assert.equal(offered.status, 200, JSON.stringify(offered));
  const accepted = await api("POST", `/offers/${offered.data.id}/accept`);
  assert.equal(accepted.status, 200, JSON.stringify(accepted));
  const path = `/commercial-acceptances/${accepted.data.id}`;
  const detail = await api("GET", path);
  assert.equal(detail.status, 200, JSON.stringify(detail));
  assert.equal(detail.data.expires_at, expiry);
  assert.equal(detail.data.offer_id, offered.data.id);
  assert.equal(detail.data.quotation_id, null);
  assert.equal(detail.data.snapshot.items[0].unit_price, "7.5000");
  assert.equal(detail.data.snapshot.commission, undefined);
  assert.equal(detail.data.checkout_id, null);
  const time = app.now();
  try {
    app.advance(61000);
    // Historical terms remain readable; this does not authorise a new expired stock hold.
    const expired = await api("GET", path);
    assert.equal(expired.status, 200);
    assert.deepEqual(expired.data, detail.data);
    assert.equal((await api("POST", "/checkouts", "buyer", {
      acceptance_id: accepted.data.id, address_id: await app.address(),
    })).error.code, "TERMS_EXPIRED");
  } finally { app.setTime(time); }
});

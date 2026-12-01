import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { notificationLabel, retryAllowed, revisionAllowed, settlementHold, settlementPath, settlementReady } from "../src/components/phase3/operations/model.ts";
import type { Settlement, Notification } from "../src/components/phase3/operations/model.ts";
import type { OrderDocument } from "../src/components/phase2/orders/model.ts";

const ready: Settlement = { id: "settlement", order_id: "order", supplier_id: "supplier", amount: "120.00", state: "pending", evidence: null, order_state: "delivered", open_disputes: 0, open_reconciliations: 0 };
test("demo settlements require explicit delivered and hold-free readiness", () => {
  assert.equal(settlementReady(ready), true);
  for (const patch of [{ order_state: undefined }, { open_disputes: undefined }, { open_reconciliations: undefined }, { order_state: "shipped" }, { state: "settled_demo" }, { state: "void" }, { open_disputes: 1 }, { open_reconciliations: 1 }]) {
    assert.equal(settlementReady({ ...ready, ...patch }), false);
  }
  assert.match(settlementHold({ ...ready, open_disputes: undefined }), /Readiness unavailable/);
  assert.match(settlementHold({ ...ready, state: "settled_demo" }), /No bank transfer/);
});
test("document entry offers paginated recent orders before secondary ID lookup with one detail loader", async () => {
  const source = await readFile("src/components/phase3/operations/documents.tsx", "utf8");
  assert.match(source, /\/orders\?page=\$\{page\}&limit=10/);
  assert.match(source, /caption="Recent orders with document access"/);
  assert.match(source, /date\(order\.created_at\)/);
  assert.match(source, /Status value=\{order\.state\}/);
  assert.match(source, /href=\{`\/workspaces\/admin\/documents\/\$\{order\.id\}`\}>Open documents/);
  assert.match(source, /<Pagination page=\{page\}/);
  assert.match(source, /<details><summary>Find by order ID<\/summary>/);
  assert.match(source, /loading=\{order\.loading \|\| read\.loading\}/);
  assert.doesNotMatch(source, /<ReadState \{\.\.\.order\}/);
  assert.doesNotMatch(source, /no global document list API|Copy its order ID above/i);
});
test("retries exclude active, completed, pending and uncertain SMTP outcomes", () => {
  assert.equal(retryAllowed("failed", "DOCUMENT_RENDER_FAILED"), true);
  for (const state of ["running", "pending", "completed", "recorded", "accepted", "uncertain"]) assert.equal(retryAllowed(state), false);
  assert.equal(retryAllowed("failed", "EMAIL_DELIVERY_UNCERTAIN"), false);
});
test("email evidence never equates recording or SMTP acceptance with delivery", () => {
  const row: Notification = { id: "email", event_id: "event", recipient_company_id: "company", state: "recorded", provider_reference: null, last_error_code: null, created_at: "", recorded_at: null };
  assert.match(notificationLabel(row), /not confirmed delivered/i);
  assert.match(notificationLabel({ ...row, state: "accepted" }), /not confirmed delivered/i);
  assert.match(notificationLabel({ ...row, state: "uncertain" }), /sender mailbox/);
});
test("supplier ledger reads always carry the selected company", () => {
  assert.equal(settlementPath("company-a"), "/supplier/settlements?company_id=company-a");
  assert.equal(settlementPath(), "/admin/settlements");
  assert.equal(settlementPath("a&b"), "/supplier/settlements?company_id=a%26b");
});
test("only the latest generated document of its type can be corrected", () => {
  const first: OrderDocument = { id: "first", type: "invoice", version: 1, state: "generated", filename: "invoice.pdf", created_at: "" };
  const next = { ...first, id: "second", version: 2, state: "pending" };
  assert.equal(revisionAllowed(first, [first]), true);
  assert.equal(revisionAllowed(first, [first, next]), false);
  assert.equal(revisionAllowed(next, [first, next]), false);
  assert.equal(revisionAllowed({ ...next, state: "generated" }, [first, next]), true);
  assert.equal(revisionAllowed({ ...first, state: "superseded" }, [first]), false);
});
test("operations use real scoped APIs, shared confirmation and fresh reads after failures", async () => {
  const shared = await readFile("src/components/phase3/operations/shared.tsx", "utf8");
  assert.match(shared, /requestConfirmation/);
  assert.match(shared, /setLocked\(true\)/);
  assert.match(shared, /setLocked\(false\); \}, \[context\]/);
  assert.match(shared, /page > last/);
  const queues = await readFile("src/components/phase3/operations/queues.tsx", "utf8");
  assert.match(queues, /row\.supplier_id !== company\.company_id/);
  assert.match(queues, /query\.set\("company_id", company\.company_id\)/);
  assert.match(queues, /\/admin\/events\/failed/);
  assert.match(queues, /\/admin\/payment-reconciliations/);
  assert.match(queues, /disabled=\{disabled \|\| !settlementReady\(reviewed\)\}/);
  assert.match(queues, /\/admin\/disputes\?state=open&order_id=/);
  assert.match(queues, /\/admin\/checkouts\/\$\{order\.data\.checkout_id\}/);
  assert.match(queues, /\/admin\/jobs\/\$\{id\}/);
  assert.match(queues, /\/admin\/notifications\/\$\{id\}/);
  assert.doesNotMatch(queues, /\/internal\/jobs\/run/);
  const docs = await readFile("src/components/phase3/operations/documents.tsx", "utf8");
  assert.match(docs, /\/orders\/\$\{orderId\}\/documents/);
  assert.match(docs, /\/admin\/documents\/\$\{doc\.id\}\/revisions/);
  assert.match(docs, /\/admin\/documents\/\$\{doc\.id\}\/retry/);
  assert.match(docs, /revisionAllowed/);
});

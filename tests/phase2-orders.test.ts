import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { z } from "zod";
import { configuration, documentEligible, exactMoney, fundingAmount, money, nextStage, selectedReorder, validatedText } from "../src/components/phase2/orders/model.ts";
import type { OrderState, ReorderPreview } from "../src/components/phase2/orders/model.ts";

test("fulfilment presents only the immediate next stage", () => {
  assert.equal(nextStage("order"), "packed");
  assert.equal(nextStage("packed"), "shipped");
  assert.equal(nextStage("shipped"), "delivered");
  for (const state of ["delivered", "settled", "cancelled"] as OrderState[])
    assert.equal(nextStage(state), undefined);
});

test("document availability follows money, packing and cancellation gates", () => {
  assert.equal(documentEligible("receipt", "order", "gateway"), true);
  assert.equal(documentEligible("receipt", "packed", "bank_transfer"), true);
  assert.equal(documentEligible("receipt", "delivered", "credit"), false);
  assert.equal(documentEligible("receipt", "order", "no_payment_required"), false);
  assert.equal(documentEligible("packing_list", "order", "gateway"), false);
  for (const state of ["packed", "shipped", "delivered", "settled"] as OrderState[])
    assert.equal(documentEligible("packing_list", state, "credit"), true);
  assert.equal(documentEligible("invoice", "cancelled", "gateway"), false);
  assert.equal(documentEligible("purchase_order", "cancelled", "credit"), false);
  // Proforma reads remain eligible for a confirmed checkout even if its order is cancelled.
  assert.equal(documentEligible("proforma", "cancelled", "gateway"), true);
});

test("reorder uses reviewed current preview and excludes unavailable lines", () => {
  const preview: ReorderPreview = {
    order_id: "order", buyer_id: "buyer", preview_hash: "a".repeat(64),
    items: [
      { product_id: "available", quantity: "12.0000", configuration: { size: "Large" }, valid: true, price_changed: true },
      { product_id: "unavailable", quantity: "6", configuration: {}, valid: false },
      { product_id: "not-selected", quantity: "10", configuration: {}, valid: true },
    ],
  };
  assert.deepEqual(selectedReorder(preview, [0, 1]), {
    preview_hash: preview.preview_hash,
    items: [{ product_id: "available", quantity: "12.0000", configuration: { size: "Large" } }],
  });
  assert.throws(() => selectedReorder(preview, []), /Select at least one/);
  assert.throws(() => selectedReorder(preview, [1]), /Select at least one/);
  assert.equal(preview.items.length, 3);
});

test("full-value funding comparison uses exact paise and rejects invalid precision", () => {
  assert.equal(exactMoney("012.3", "12.30"), true);
  assert.equal(exactMoney("0", "0.00"), true);
  assert.equal(exactMoney("100.01", "100.00"), false);
  assert.equal(exactMoney("100.001", "100.00"), false);
  for (const value of ["", "-1", "1e2", "NaN", "100.", ".50", "100,00"])
    assert.equal(exactMoney(value, "100.00"), false);
  assert.equal(exactMoney("999999999999.99", "999999999999.99"), true);
});

test("snapshot display keeps meaningful options and avoids fabricated missing prices", () => {
  assert.equal(configuration({ paper_weight: "120 gsm", colour: "Blue" }), "Paper weight: 120 gsm, Colour: Blue");
  assert.equal(configuration({}), "Standard configuration");
  assert.equal(money(undefined), "Not recorded");
  assert.equal(money("invalid"), "Not recorded");
  assert.match(money("1234.50"), /1,234\.50/);
});

test("funding amounts match the backend moneyInput syntax, not only numerical equality", () => {
  for (const value of ["0", "0.01", "12.3", "9999999999.99"]) assert.equal(fundingAmount(value), true);
  for (const value of ["012.30", "10000000000", "1.001", "-1", "1e2", " 12.30", ".50"])
    assert.equal(fundingAmount(value), false);
});

test("text validation applies backend trimmed lengths before any request", () => {
  assert.equal(validatedText("  received damaged  ", "Reason", 3, 1000), "received damaged");
  assert.throws(() => validatedText("   ", "Reason", 1, 1000), /Reason must contain/);
  assert.throws(() => validatedText(" a ", "Reason", 3, 1000), /3 to 1000/);
  assert.equal(validatedText("x".repeat(3000), "Reason", 3, 3000).length, 3000);
  assert.throws(() => validatedText("x".repeat(3001), "Reason", 3, 3000), /3 to 3000/);
});

test("screen integration uses owned entrypoint and exact funding read fields", () => {
  const root = new URL("../src/components/phase2/orders/", import.meta.url);
  const entry = readFileSync(new URL("index.tsx", root), "utf8");
  const funding = readFileSync(new URL("funding.tsx", root), "utf8");
  const disputes = readFileSync(new URL("disputes.tsx", root), "utf8");
  assert.match(entry, /export function OrderScreens/);
  assert.match(entry, /"orders" \| "disputes" \| "funding"/);
  assert.match(funding, /\/admin\/checkouts\?/);
  assert.match(funding, /credit_approval/);
  assert.match(funding, /bank_confirmation/);
  assert.match(funding, /confirm-bank-transfer/);
  assert.match(funding, /credit-approval/);
  assert.doesNotMatch(disputes, /\/admin\/disputes\?/);
  assert.doesNotMatch(entry + funding + disputes, /\.total_pages/);
  assert.match(entry + funding + disputes, /Math\.ceil\([^)]*\.total \/ [^)]*\.limit\)/);
  assert.match(entry, /import "\.\/orders\.css"/);
  assert.match(entry, /className="p2-orders-view"/);
  assert.doesNotMatch(entry + funding + disputes, /location\.(?:assign|href|reload)|JSON\.parse/);
});

test("stale parent reads disable document, dispute and reorder writes", () => {
  const root = new URL("../src/components/phase2/orders/", import.meta.url);
  const entry = readFileSync(new URL("index.tsx", root), "utf8");
  const documents = readFileSync(new URL("documents.tsx", root), "utf8");
  const shared = readFileSync(new URL("shared.tsx", root), "utf8");
  assert.match(entry, /<OrderDocuments[^>]*disabled=\{disabled\}/);
  assert.match(entry, /<OrderDisputes[^>]*disabled=\{disabled\}/);
  assert.match(entry, /<Reorder[^>]*disabled=\{disabled\}/);
  assert.match(documents, /!hasIdentity/);
  assert.match(shared, /completedRevision !== revision/);
  assert.match(shared, /keys\.current\.delete\(intent\)/);
  assert.match(shared, /approvers\?page=\$\{page\}&limit=100/);
  assert.match(shared, /page \* result\.limit >= result\.total/);
});

test("order filters stay compact with a labelled secondary date disclosure and UTC bounds", () => {
  const root = new URL("../src/components/phase2/orders/", import.meta.url);
  const entry = readFileSync(new URL("index.tsx", root), "utf8");
  const funding = readFileSync(new URL("funding.tsx", root), "utf8");
  const css = readFileSync(new URL("orders.css", root), "utf8");
  assert.match(entry, /className="p2-order-toolbar" role="group" aria-label="Order filters"/);
  assert.match(entry, /aria-expanded=\{datesOpen\} aria-controls=\{datesId\}/);
  assert.match(entry, /id=\{datesId\} hidden=\{!datesOpen\}/);
  assert.match(entry, /date_from", `\$\{appliedDates.from\}T00:00:00.000Z`/);
  assert.match(entry, /date_to", `\$\{appliedDates.to\}T23:59:59.999Z`/);
  assert.match(entry, /dateFrom > dateTo/);
  assert.match(entry, /function clearFilters\(\)[\s\S]*?setArchived\(""\)[\s\S]*?setDateFrom\(""\); setDateTo\(""\); setPage\(1\)/);
  assert.match(funding, /p2-funding-toolbar" role="group" aria-label="Funding filters"/);
  assert.match(funding, /setState\(""\); setFunding\(""\); setPage\(1\)/);
  assert.doesNotMatch(entry + funding, /className="p2-filter-grid"/);
  assert.match(css, /flex-wrap: wrap/);
  assert.match(css, /width: min\(100%, 480px\)/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /@media \(max-width: 480px\)/);
});

test("business UUID validation matches the orders API identifier contract", () => {
  const entry = readFileSync(new URL("../src/components/phase2/orders/index.tsx", import.meta.url), "utf8");
  const pattern = entry.match(/const businessIdPattern = \/(.+)\/i;/);
  assert.ok(pattern);
  const validator = new RegExp(pattern[1], "i");
  for (const value of [
    "12345678-1234-4123-8123-123456789abc",
    "ABCDEF12-1234-7123-ABCD-123456789ABC",
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "", "Business name", "12345678-1234-0123-8123-123456789abc",
    "12345678-1234-4123-7123-123456789abc",
    "12345678-1234-4123-8123-123456789abc&status=settled",
  ]) assert.equal(validator.test(value), z.uuid().safeParse(value).success, value);
  assert.match(entry, /buyerId\.trim\(\)/);
  assert.match(entry, /supplierId\.trim\(\)/);
  assert.match(entry, /buyer && !businessIdPattern\.test\(buyer\)/);
  assert.match(entry, /supplier && !businessIdPattern\.test\(supplier\)/);
});

test("secondary business filters preserve workspace scope, apply explicitly and reset pagination", () => {
  const entry = readFileSync(new URL("../src/components/phase2/orders/index.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/server/orders/routes.ts", import.meta.url), "utf8");
  assert.match(api, /buyer_id: id\.optional\(\), supplier_id: id\.optional\(\)/);
  assert.match(entry, /aria-expanded=\{businessesOpen\} aria-controls=\{businessesId\}/);
  assert.match(entry, /id=\{businessesId\} hidden=\{!businessesOpen\}/);
  assert.match(entry, /Advanced manual filters\. Enter business UUIDs, not names/);
  assert.match(entry, /company\?\.kind !== "buyer" && <Field label="Buyer business UUID"/);
  assert.match(entry, /company\?\.kind !== "supplier" && <Field label="Supplier business UUID"/);
  assert.match(entry, /const buyer = company\?\.kind === "buyer" \? company\.company_id : appliedBusinesses\.buyer/);
  assert.match(entry, /const supplier = company\?\.kind === "supplier" \? company\.company_id : appliedBusinesses\.supplier/);
  assert.match(entry, /if \(buyer\) query\.set\("buyer_id", buyer\)/);
  assert.match(entry, /if \(supplier\) query\.set\("supplier_id", supplier\)/);
  assert.match(entry, /setAppliedBusinesses\(\{ buyer: buyer\.toLowerCase\(\), supplier: supplier\.toLowerCase\(\) \}\); setPage\(1\)/);
  assert.match(entry, /setBuyerId\(""\); setSupplierId\(""\); setAppliedBusinesses\(\{ buyer: "", supplier: "" \}\)/);
});

test("orders recover to the last valid page only after a successful current read", () => {
  const entry = readFileSync(new URL("../src/components/phase2/orders/index.tsx", import.meta.url), "utf8");
  assert.match(entry, /if \(read\.loading \|\| read\.error \|\| !read\.data\) return/);
  assert.match(entry, /const lastPage = Math\.max\(1, Math\.ceil\(read\.data\.total \/ read\.data\.limit\)\)/);
  assert.match(entry, /if \(page > lastPage\) setPage\(lastPage\)/);
  assert.match(entry, /\[read\.loading, read\.error, read\.data, page\]/);
});

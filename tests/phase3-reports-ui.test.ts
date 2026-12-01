import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { downloadReport, emptyFilters, reportQuery, reportRole } from "../src/components/phase3/reports/contracts.ts";
import type { Membership, Profile } from "../src/components/workspace/api.ts";

const supplierId = "6d853e09-f3f7-4b24-8a3a-e9878be02bd8";
const otherId = "6d853e09-f3f7-4b24-8a3a-e9878be02bd9";
const profile: Profile = { id: "user", display_name: "Report operator", status: "active", is_admin: true, memberships: [] };
const company: Membership = { id: "membership", company_id: supplierId, kind: "supplier", role: "owner", name: "Supplier business", verification_status: "approved", company_status: "active" };

test("reports require the active owner workspace or a platform admin workspace", () => {
  assert.equal(reportRole(profile), "admin");
  assert.equal(reportRole({ ...profile, is_admin: false }), null);
  assert.equal(reportRole(profile, company), "supplier");
  assert.equal(reportRole(profile, { ...company, role: "member" }), null);
  assert.equal(reportRole(profile, { ...company, kind: "buyer" }), null);
  assert.equal(reportRole(profile, { ...company, company_status: "suspended" }), null);
  assert.equal(reportRole({ ...profile, status: "suspended" }, company), null);
});
test("report reads and exports share inclusive UTC order-created scope", () => {
  const query = new URLSearchParams(reportQuery({ from: "2026-12-01", to: "2026-12-03", supplier: supplierId }));
  assert.equal(query.get("date_from"), "2026-12-01T00:00:00.000Z");
  assert.equal(query.get("date_to"), "2026-12-03T23:59:59.999Z");
  assert.equal(query.get("supplier_id"), supplierId);
  assert.equal(reportQuery(emptyFilters), "");
});
test("supplier scope is bound to the selected business, never a draft supplier override", () => {
  const query = new URLSearchParams(reportQuery({ ...emptyFilters, supplier: otherId }, supplierId));
  assert.equal(query.get("company_id"), supplierId);
  assert.equal(query.has("supplier_id"), false);
});
test("invalid ranges and malformed supplier scope fail before requests", () => {
  for (const fields of [
    { ...emptyFilters, from: "2026-12-04", to: "2026-12-03" },
    { ...emptyFilters, from: "2026-02-30" },
    { ...emptyFilters, from: "not-a-date" },
    { ...emptyFilters, supplier: "invalid" },
  ]) assert.throws(() => reportQuery(fields));
});
test("CSV export surfaces server limit errors and never retries", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, options) => {
    calls++; assert.equal(input, "/api/browser/admin/exports/orders?date_from=test");
    assert.equal(options?.credentials, "same-origin");
    assert.equal((options?.headers as Record<string, string>)["x-pt-browser"], "1");
    return new Response(JSON.stringify({ error: { code: "EXPORT_LIMIT", message: "Narrow filters to at most 1,000 orders." } }), { status: 422 });
  };
  try {
    await assert.rejects(downloadReport("/admin/exports/orders?date_from=test", "orders.csv"), /Narrow filters/);
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
test("export does not save a JSON or HTML response as a CSV", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { headers: { "content-type": "application/json" } });
  try { await assert.rejects(downloadReport("/supplier/exports/settlements", "settlements.csv"), /did not return a CSV/); }
  finally { globalThis.fetch = original; }
});
test("report screen uses authoritative totals and per-unit category rows, not sliced totals or synthetic charts", async () => {
  const source = await readFile("src/components/phase3/reports/index.tsx", "utf8");
  assert.match(source, /result\.overview\.confirmed_orders/);
  assert.match(source, /fill_rate_by_unit\.map/);
  assert.match(source, /result\.categories\.map/);
  assert.match(source, /result\.overview\.definitions\.confirmed_orders \?\? "Non-cancelled confirmed orders"/);
  assert.doesNotMatch(source, /Order count includes cancelled orders/);
  assert.match(source, /Settlement dates use the related order/);
  assert.match(source, /role === "admin" && <button[^>]+[\s\S]*?exportCsv\("orders"\)/);
  assert.match(source, /disabled=\{!!exporting \|\| changed\}/);
  assert.doesNotMatch(source, /\.slice\(|\.reduce\(|<svg|<canvas|Math\.random|window\.alert/);
});
test("dashboard shows backend failure counts, readiness and real phase three links", async () => {
  const source = await readFile("src/components/phase2/dashboard.tsx", "utf8");
  for (const target of ["operations", "categories", "settlements", "reports", "imports", "disputes"]) assert.ok(source.includes("${base}/" + target), target);
  assert.match(source, /data\.failed_jobs/);
  assert.match(source, /data\.failed_events/);
  assert.match(source, /SMTP acceptance tracked, not inbox delivery/);
  assert.match(source, /item\.po_ready/);
  assert.match(source, /item\.invoice_ready/);
  assert.doesNotMatch(source, /catch\(\(\) => \{\}\)/);
});

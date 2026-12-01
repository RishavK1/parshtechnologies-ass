import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { allowedTypes, applyBody, canChange, canUpload, historyPath, pageCount, readCsvFile, summaryText, uncertainWrite } from "../src/components/phase3/imports/model.ts";
import type { ImportJob } from "../src/components/phase3/imports/model.ts";

const buyer = { company_id: "buyer", kind: "buyer", role: "member", company_status: "active" };
const supplier = { company_id: "supplier", kind: "supplier", role: "owner", company_status: "active" };
const job: ImportJob = {
  id: "import", company_id: "buyer", created_by: "uploader", type: "buyer_order", state: "validated",
  summary: { total: 2, valid: 2, invalid: 0 }, validation_hash: "a".repeat(64),
  created_at: "2026-12-01T00:00:00Z", validated_at: "2026-12-01T00:01:00Z", applied_at: null, applied_result: null,
};
const root = new URL("../src/components/phase3/imports/", import.meta.url);
const source = (file: string) => readFileSync(new URL(file, root), "utf8");

test("import types and upload permission match buyer-member / supplier-owner contracts", () => {
  assert.deepEqual(allowedTypes("buyer"), ["buyer_order"]);
  assert.deepEqual(allowedTypes("supplier"), ["catalogue", "price_tiers"]);
  assert.deepEqual(allowedTypes("admin"), []);
  assert.equal(canUpload(buyer), true);
  assert.equal(canUpload(supplier), true);
  assert.equal(canUpload({ ...supplier, role: "member" }), false);
  assert.equal(canUpload({ ...buyer, company_status: "suspended" }), false);
  assert.equal(canUpload({ ...supplier, company_status: "suspended" }), false);
});

test("only the same uploader in the matching active workspace may change open imports", () => {
  assert.equal(canChange(job, buyer, "uploader"), true);
  assert.equal(canChange(job, buyer, "other-member"), false);
  assert.equal(canChange(job, { ...buyer, company_id: "other-company" }, "uploader"), false);
  assert.equal(canChange(job, { ...buyer, company_status: "suspended" }, "uploader"), false);
  assert.equal(canChange({ ...job, company_id: "supplier", type: "catalogue" }, supplier, "uploader"), true);
  assert.equal(canChange({ ...job, company_id: "supplier", type: "catalogue" }, { ...supplier, role: "member" }, "uploader"), false);
  assert.equal(canChange({ ...job, type: "catalogue" }, buyer, "uploader"), false);
  for (const state of ["applied", "cancelled"] as const) assert.equal(canChange({ ...job, state }, buyer, "uploader"), false);
});

test("atomic apply sends only the current complete valid preview identity", () => {
  assert.deepEqual(applyBody(job), { validation_hash: "a".repeat(64) });
  for (const state of ["uploaded", "invalid", "applied", "cancelled"] as const)
    assert.throws(() => applyBody({ ...job, state }), /Validate all rows/);
  for (const validation_hash of [null, "", "stale", "A".repeat(64)])
    assert.throws(() => applyBody({ ...job, validation_hash }), /Validate all rows/);
  for (const summary of [null, {}, { total: 0, valid: 0, invalid: 0 }, { total: 2, valid: 1, invalid: 1 }, { total: 2, valid: 1, invalid: 0 }, { total: 2, valid: 2, invalid: 0, file_error: true }])
    assert.throws(() => applyBody({ ...job, summary }), /Validate all rows/);
});

test("history requests active-company server scoping and uses DTO total/limit, not visible row count", () => {
  const query = new URL(historyPath("company / one", 4), "https://example.test");
  assert.equal(query.pathname, "/imports");
  assert.equal(query.searchParams.get("company_id"), "company / one");
  assert.equal(query.searchParams.get("page"), "4");
  assert.equal(query.searchParams.get("limit"), "20");
  assert.equal(pageCount({ total: 45, limit: 20 }), 3);
  assert.equal(pageCount({ total: 0, limit: 20 }), 1);
  assert.equal(pageCount({ total: 100, limit: 0 }), 1);
  assert.equal(pageCount(null), 1);
  assert.match(source("history.tsx"), /wrongScope/);
  assert.doesNotMatch(source("history.tsx"), /items\.filter/);
  assert.match(source("shared.tsx"), /result\.total/);
  assert.match(source("shared.tsx"), /result\.page/);
});

test("unvalidated database summary defaults never display undefined row counts", () => {
  assert.equal(summaryText({}), "Not yet validated");
  assert.equal(summaryText(null), "Not yet validated");
  assert.equal(summaryText({ total: 2, valid: 1, invalid: 1 }), "2 total, 1 valid, 1 invalid");
  assert.match(summaryText({ total: 0, valid: 0, invalid: 1, file_error: true }), /file error/);
});

test("CSV upload respects byte limits, exact content and UTF-8 without trusting extension or MIME", async () => {
  const csv = 'quantity,configuration\r\n12,"{""size"":""Large""}"\r\n';
  assert.equal(await readCsvFile(new File([csv], "order.csv")), csv);
  assert.equal(await readCsvFile(new File(["x".repeat(131072)], "maximum.csv")), "x".repeat(131072));
  for (const content of ["", " ", "header\n\0", "header\n\ufffd", "x".repeat(131073), "é".repeat(65537)])
    await assert.rejects(readCsvFile(new File([content], "bad.csv")), /UTF-8|non-empty/);
  await assert.rejects(readCsvFile(new File([new Uint8Array([0xff, 0xfe])], "bad.csv")), /UTF-8/);
  await assert.rejects(readCsvFile({ size: 5, arrayBuffer: async () => { throw new Error("unreadable"); } }), /could not be read/);
});

test("transport/server uncertainty locks writes, while definitive validation errors do not", () => {
  for (const error of [new TypeError("fetch failed"), { status: undefined }, { status: 408 }, { status: 0, code: "REQUEST_TIMEOUT" }, { status: 503 }, { status: 200, code: "INVALID_RESPONSE" }])
    assert.equal(uncertainWrite(error), true);
  for (const error of [{ status: 422, code: "CSV_SIZE" }, { status: 403, code: "IMPORT_OWNER" }, { status: 409, code: "IMPORT_CHANGED" }])
    assert.equal(uncertainWrite(error), false);
  const shared = source("shared.tsx");
  assert.match(shared, /running\.current \|\| locked\.current/);
  assert.match(shared, /locked\.current = true/);
  assert.doesNotMatch(shared, /setInterval|idempotencyKey/);
});

test("screens wire real import/template routes, uploader gates, recorded rows and app confirmations", () => {
  const entry = source("index.tsx"), detail = source("detail.tsx"), upload = source("upload.tsx");
  assert.match(entry, /export function ImportScreens/);
  assert.match(entry, /segments\[0\] === "new"/);
  assert.match(upload, /\/import-templates\/\$\{type\}/);
  assert.match(upload, /command\.write<\{ id: string \}>\("\/imports", \{ company_id: company\.company_id, type, csv \}\)/);
  assert.match(upload, /template\.data!\.template/);
  assert.match(upload, /requestConfirmation/);
  assert.match(upload, /Find category and schema IDs/);
  assert.match(upload, /\/categories\/\$\{encodeURIComponent\(id\)\}/);
  assert.match(upload, /category\.data\.schema\.definitions/);
  assert.match(detail, /\/rows\?\$\{scope\}&page=\$\{page\}&limit=20/);
  assert.match(detail, /row\.source_line/);
  assert.match(detail, /row\.errors\.map/);
  assert.match(detail, /applyBody\(job\)/);
  assert.match(detail, /canChange\(job, company, profile\.id\)/);
  assert.match(detail, /reviewedHash === job\.validation_hash/);
  assert.match(detail, /<Confirmation/);
  assert.match(detail, /IMPORT_CHANGED/);
  assert.match(detail, /No order is placed and no payment is taken/);
  assert.match(detail, /price schedules will be replaced/);
  for (const file of ["detail.tsx", "upload.tsx", "history.tsx", "shared.tsx"])
    assert.doesNotMatch(source(file), /\b(?:alert|confirm|prompt)\s*\(|beforeunload|location\.reload/);
});

test("import styling stays scoped with compact aligned rails, no underlines and mobile touch targets", () => {
  const css = source("imports.css");
  assert.match(css, /\.p3-imports \.p3-import-rail \{ width: min\(100%, 848px\)/);
  assert.match(css, /text-decoration: none/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /white-space: pre-wrap/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|margin-inline: auto|transition: all|linear-gradient/i);
});

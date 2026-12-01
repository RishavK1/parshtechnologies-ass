import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { availableStock, fileAssociations, selectionLabel, skuPattern, taxBasisPoints } from "../src/components/phase2/supplier/model.ts";

test("supplier tax entry converts decimal percentages to integer basis points", () => {
  assert.equal(taxBasisPoints("18"), 1800);
  assert.equal(taxBasisPoints("0.01"), 1);
  assert.equal(taxBasisPoints("18.25"), 1825);
  assert.equal(taxBasisPoints("100.00"), 10000);
  assert.equal(taxBasisPoints("0"), 0);
});
test("supplier tax entry rejects precision loss, negative rates and over-limit rates", () => {
  for (const value of ["", "100.01", "101", "18.001", "-1", "Infinity", "1e2"]) assert.throws(() => taxBasisPoints(value));
  assert.throws(() => taxBasisPoints(null));
});
test("stock availability preserves four-decimal precision without floating point rounding", () => {
  assert.equal(availableStock("1000000000.0001", "999999999.9999"), "0.0002");
  assert.equal(availableStock("12.5000", "2.2500"), "10.25");
  assert.equal(availableStock("10", "10"), "0");
  assert.equal(availableStock("0", "0.0001"), "-0.0001");
});
test("configuration balance labels use real schema labels and honest base fallback", () => {
  assert.equal(selectionLabel({}, {}), "All product stock");
  assert.equal(selectionLabel({ colour: "Blue" }, { colour: { label: "Colour", required: true, values: ["Blue"] } }), "Colour: Blue");
});
test("supplier root exposes owner-only operations and scoped listing", async () => {
  const source = await readFile(new URL("../src/components/phase2/supplier/index.tsx", import.meta.url), "utf8");
  assert.match(source, /export function SupplierTools/);
  assert.match(source, /company\.role !== "owner"/);
  assert.match(source, /supplier\/products\?company_id=/);
  assert.match(source, /WorkspaceLink as Link/);
  assert.doesNotMatch(source, /location\.(?:href|reload|replace)/);
});
test("stock adjustments retain one exact intent for uncertain retries", async () => {
  const source = await readFile(new URL("../src/components/phase2/supplier/inventory.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(!intent\.current\)/);
  assert.match(source, /request_key: crypto\.randomUUID\(\)/);
  assert.match(source, /body: intent\.current/);
  assert.match(source, /idempotencyKey: intent\.current\.request_key/);
  assert.match(source, /disabled=\{uncertain\}/);
  assert.match(source, /setUncertain\(true\)/);
  assert.doesNotMatch(source, /method: "PUT"/);
});
test("normal supplier configuration uses schema controls rather than JSON text input", async () => {
  const source = await readFile(new URL("../src/components/phase2/supplier/product-editor.tsx", import.meta.url), "utf8");
  assert.match(source, /category\.schema\.definitions/);
  assert.match(source, /Excluded combinations/);
  assert.match(source, /role="tablist"/);
  assert.match(source, /latest\.updated_at !== product\.updated_at/);
  const draftForm = source.slice(source.indexOf("function DraftForm"), source.indexOf("function ProductPricing"));
  assert.doesNotMatch(draftForm, /JSON\.parse|textarea[^>]*json/i);
});
test("supplier styling is locally imported, scoped and uses existing palette tokens", async () => {
  const root = await readFile(new URL("../src/components/phase2/supplier/index.tsx", import.meta.url), "utf8");
  const css = await readFile(new URL("../src/components/phase2/supplier/supplier.css", import.meta.url), "utf8");
  assert.match(root, /import "\.\/supplier\.css"/);
  assert.match(root, /className="p2-supplier-view"/);
  assert.match(css, /\.p2-supplier-view \.p2-supplier-form/);
  assert.match(css, /width: min\(100%, 848px\)/);
  assert.match(css, /@media \(max-width: 768px\)/);
  assert.match(css, /input\[type="file"\]/);
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b|rgba?\(|oklch\(/i);
});
test("supplier public product previews use the implemented catalogue route", async () => {
  for (const filename of ["index.tsx", "product-editor.tsx"]) {
    const source = await readFile(new URL(`../src/components/phase2/supplier/${filename}`, import.meta.url), "utf8");
    assert.match(source, /href=\{`\/catalogue\/\$\{product\.id\}`\}/);
    assert.doesNotMatch(source, /href=\{`\/products\//);
  }
});
test("supplier forms fingerprint button-only tier, exclusion and modifier changes", async () => {
  const source = await readFile(new URL("../src/components/phase2/supplier/product-editor.tsx", import.meta.url), "utf8");
  assert.match(source, /<ActionForm changeKey=\{JSON\.stringify\(\{ options, excluded, adjustments, migrate \}\)\}/);
  assert.match(source, /<ActionForm changeKey=\{JSON\.stringify\(tiers\)\}/);
});
test("product file writes strip database-only fields from GET associations", () => {
  const file = { product_id: "read-only-id", file_id: "file-id", compliance_type: "safety", public: false };
  assert.deepEqual(fileAssociations([file]), [{ file_id: "file-id", compliance_type: "safety", public: false }]);
  assert.equal(Object.hasOwn(fileAssociations([file])[0], "product_id"), false);
});
test("SKU validation uses a valid Unicode-sets browser pattern", () => {
  const pattern = new RegExp(`^(?:${skuPattern})$`, "v");
  for (const sku of ["ABC-123", "part.42", "item_12", "x"]) assert.equal(pattern.test(sku), true);
  for (const sku of ["bad sku", "-starts-with-dash", "x/42", "", "x".repeat(81)]) assert.equal(pattern.test(sku), false);
});
test("uncertain stock intent cannot silently disappear through client navigation", async () => {
  const source = await readFile(new URL("../src/components/phase2/supplier/inventory.tsx", import.meta.url), "utf8");
  assert.match(source, /if \(intent\.current\) \{ addNavigationBlock\(event, \{[^}]*hard: true/);
  assert.match(source, /addEventListener\("pt:before-navigate", navigate\)/);
  assert.match(source, /addNavigationBlock\(event,/);
  assert.doesNotMatch(source, /beforeunload/);
});

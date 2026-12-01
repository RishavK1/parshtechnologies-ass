import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { attributeFilter, cataloguePage, hasDuplicateLines, illustrationKind, pageCount, previewInput, sumPrices } from "../src/components/phase2/catalogue/contracts.ts";

const line = { product_id: "published-product", quantity: "12.5", configuration: { colour: "Blue", size: "Large" } };
test("catalogue pagination rejects invalid URL pages and recovers stale pages without discarding filters", () => {
  for (const value of [null, "-1", "0", "1.5", "NaN", "Infinity", "9007199254740992"]) assert.equal(cataloguePage(value), 1);
  assert.equal(cataloguePage("2"), 2);
  const source = readFileSync("src/components/phase2/catalogue/discovery.tsx", "utf8");
  assert.match(source, /data\.page !== page/);
  assert.match(source, /page <= pageCount\(data\)/);
  assert.match(source, /new URLSearchParams\(query\)/);
});
test("anonymous pricing never invents a buyer company", () => {
  assert.deepEqual(previewInput(line), line);
  assert.equal(Object.hasOwn(previewInput(line), "buyer_company_id"), false);
  assert.deepEqual(previewInput(line, "selected-buyer"), { ...line, buyer_company_id: "selected-buyer" });
});
test("URL attribute choices reject non-records, reserved keys and non-string values", () => {
  for (const input of ["null", "[]", "bad JSON", "42"]) assert.deepEqual(attributeFilter(input), {});
  assert.deepEqual(attributeFilter('{"colour":"Blue","size":42,"__proto__":"x","constructor":"x","bad-key":"x"}'), { colour: "Blue" });
});
test("quick order combines identity by product and canonical configuration, not quantity", () => {
  assert.equal(hasDuplicateLines([line, { ...line, quantity: "99", configuration: { size: "Large", colour: "Blue" } }]), true);
  assert.equal(hasDuplicateLines([line, { ...line, configuration: { colour: "Red", size: "Large" } }]), false);
  assert.equal(hasDuplicateLines([]), false);
});
test("supplier merchandise summaries add exact cents without floating point", () => {
  assert.deepEqual(sumPrices([{ subtotal: "0.10", tax: "0.01", total: "0.11" }, { subtotal: "0.20", tax: "0.02", total: "0.22" }]), { subtotal: "0.30", tax: "0.03", total: "0.33" });
});
test("pagination derives its count from the backend total and limit contract", () => {
  assert.equal(pageCount({ total: 25, limit: 12 }), 3);
  assert.equal(pageCount({ total: 24, limit: 12 }), 2);
  assert.equal(pageCount({ total: 0, limit: 12 }), 1);
  assert.equal(pageCount(null), 1);
});
test("category artwork maps exact known slugs without guessing unknown categories", () => {
  assert.equal(illustrationKind("packaging"), "packaging");
  assert.equal(illustrationKind("apparel-uniforms"), "apparel");
  assert.equal(illustrationKind("electronic-components"), "electronics");
  assert.equal(illustrationKind("food-ingredients"), "food");
  assert.equal(illustrationKind("industrial-supplies"), "industrial");
  assert.equal(illustrationKind("office-hospitality"), "office");
  assert.equal(illustrationKind("new-packaging-category"), undefined);
  assert.equal(illustrationKind(undefined), undefined);
});

const discovery = readFileSync(new URL("../src/components/phase2/catalogue/discovery.tsx", import.meta.url), "utf8");
test("discovery source keeps one equal-option category selector and collapsed secondary filters", () => {
  const categoryControl = discovery.slice(discovery.indexOf("function CategoryFilter"), discovery.indexOf("export function Browse"));
  assert.equal((categoryControl.match(/<SelectField /g) ?? []).length, 1);
  assert.match(categoryControl, /options=\{\(read\.data \?\? \[\]\)\.map/);
  assert.doesNotMatch(discovery, /p2-category-grid/);
  assert.match(discovery, /<details key=\{category\} className="p2-attribute-filters">/);
  assert.match(discovery, /Product filters.*active/);
  assert.match(discovery, /Reset product filters/);
  assert.match(discovery, /category_id: value, attributes: ""/);
});
test("supplier directory source does not block results on category loading", () => {
  const suppliers = discovery.slice(discovery.indexOf("export function Suppliers"));
  assert.doesNotMatch(suppliers, /<ReadState read=\{categories\}/);
  assert.equal((suppliers.match(/<ReadState read=\{read\}/g) ?? []).length, 1);
  assert.match(suppliers, /<CategoryFilter read=\{categories\}/);
  assert.match(discovery, /Retry categories/);
});
test("discovery source retains URL state, supplier scope, API pagination and client navigation", () => {
  assert.match(discovery, /filters\.set\("supplier_id", supplier\)/);
  assert.match(discovery, /filters\.set\("attributes", attributes\)/);
  assert.match(discovery, /const products = useRead<Page<Detail>>/);
  const suppliers = discovery.slice(discovery.indexOf("export function Suppliers"));
  assert.match(suppliers, /params\.get\("category_id"\)/);
  assert.match(suppliers, /params\.get\("page"\)/);
  assert.match(suppliers, /next\.delete\("page"\)/);
  assert.match(suppliers, /router\.replace/);
  assert.match(suppliers, /pageCount\(read\.data\)/);
  assert.match(suppliers, /onChange=\{value => update\(\{ page: String\(value\) \}\)\}/);
  assert.match(suppliers, /<WorkspaceLink href=/);
});

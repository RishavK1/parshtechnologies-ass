import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { artwork, categories, categoryId, exampleConfiguration, previewInput, productPath, productsPath } from "../src/components/home/catalogue.ts";
import type { Detail } from "../src/components/home/catalogue.ts";
import { api } from "../src/components/workspace/api.ts";

const detail: Detail = {
  id: "product-1", name: "Packaging", category_id: "category-1", supplier_id: "supplier-1",
  description: "Example product", unit: "piece", currency: "INR", moq: null, tax_inclusive: false,
  allowed_options: { size: ["small", "large"], finish: ["kraft"], optional: ["blue"] },
  excluded_combinations: [],
  schema: { definitions: { size: { label: "Size", required: true }, finish: { label: "Finish", required: true }, optional: { label: "Optional", required: false } } },
  rules: { moq: "125", pack_size: "25" },
  tiers: [{ min_quantity: "100", unit_price: "9.25" }],
};

test("homepage catalogue requests are bounded, encoded and server-filtered", () => {
  const url = new URL(productsPath("category &1", " box & tray ", "supplier/1", 10000), "https://example.test");
  assert.equal(url.pathname, "/products");
  assert.equal(url.searchParams.get("limit"), "12");
  assert.equal(url.searchParams.get("page"), "1");
  assert.equal(url.searchParams.get("category_id"), "category &1");
  assert.equal(url.searchParams.get("supplier_id"), "supplier/1");
  assert.equal(url.searchParams.get("q"), "box & tray");
  assert.equal(new URL(productsPath(undefined, "", "", 1), url).searchParams.get("limit"), "1");
  assert.equal(new URL(productsPath(), url).searchParams.get("limit"), "4");
});

test("the six existing artwork categories resolve real API IDs without snapshot IDs", () => {
  const live = categories.map((category, index) => ({ id: `live-${index}`, name: category.name, slug: category.slug }));
  for (const [index, category] of categories.entries()) assert.equal(categoryId(live, category.key), `live-${index}`);
  assert.equal(categoryId([], "packaging"), undefined);
  assert.equal(categoryId(live, "all"), undefined);
  assert.equal(artwork({ ...detail, category_id: "live-0" }, live), "packaging");
});

test("hero example includes required options only and refuses excluded combinations", () => {
  assert.deepEqual(exampleConfiguration(detail), { size: "small", finish: "kraft" });
  assert.equal(exampleConfiguration({ ...detail, excluded_combinations: [{ size: "small" }] }), null);
  assert.equal(exampleConfiguration({ ...detail, allowed_options: {} }), null);
});

test("preview sends intent only, never client-calculated prices or commercial fields", () => {
  assert.deepEqual(previewInput(detail, "125", { size: "small", finish: "kraft" }), {
    product_id: "product-1", quantity: "125", configuration: { size: "small", finish: "kraft" },
  });
  assert.equal(productPath({ id: "id/with?query" }), "/catalogue/id%2Fwith%3Fquery");
});

test("homepage gateway reads and previews preserve credentials with no anonymous retry", async () => {
  const original = globalThis.fetch;
  const calls: { url: string; options?: RequestInit }[] = [];
  globalThis.fetch = async (input, options) => {
    calls.push({ url: String(input), options });
    return Response.json({ data: { subtotal: "125.00", currency: "INR" } });
  };
  try {
    await api(productsPath());
    await api("/pricing/preview", { method: "POST", body: previewInput(detail, "125", {}) });
    assert.equal(calls.length, 2);
    for (const call of calls) {
      assert.ok(call.url.startsWith("/api/browser/"));
      assert.equal(call.options?.credentials, "same-origin");
      assert.equal(call.options?.cache, "no-store");
      assert.ok(call.options?.signal);
    }
    assert.equal(calls[1].options?.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[1].options?.body)), { product_id: "product-1", quantity: "125", configuration: {} });
    globalThis.fetch = async () => {
      calls.push({ url: "failure" });
      return Response.json({ error: { code: "NOT_FOUND", message: "Not available in this context." } }, { status: 404 });
    };
    await assert.rejects(api("/products/restricted"), /Not available in this context/);
    assert.equal(calls.length, 3, "restricted reads are never replayed without auth");
  } finally { globalThis.fetch = original; }
});

test("homepage uses public list/detail contracts without fetching every card's tiers", async () => {
  const source = await readFile(new URL("../src/components/home/homepage.tsx", import.meta.url), "utf8");
  const card = source.slice(source.indexOf("function ProductCard("), source.indexOf("function Catalogue("));
  assert.doesNotMatch(card, /useHomeRead|pricing\/preview|previewPrice|basePrice/);
  assert.match(card, /Configure for price/);
  assert.match(source, /\/suppliers\?page=1&limit=2/);
  assert.match(source, /category_id=/);
  assert.match(source, /controller\.abort\(\)/);
  assert.match(source, /clearTimeout\(timer\)/);
  assert.match(source, /result\?\.fingerprint === fingerprint/);
  assert.doesNotMatch(source, /ordering and account screens are not part|previewPrice|Demo supplier/);
  const hook = await readFile(new URL("../src/components/home/live.tsx", import.meta.url), "utf8");
  assert.match(hook, /state\.key === key/);
  assert.match(hook, /!controller\.signal\.aborted/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { categories, categoryId, money, productsPath } from "../src/components/home/catalogue.ts";

test("homepage retains six equally represented category artwork destinations resolved from live IDs", () => {
  assert.equal(categories.length, 6);
  assert.equal(new Set(categories.map(category => category.key)).size, 6);
  const live = categories.map((category, index) => ({ id: `server-category-${index}`, name: category.name, slug: category.slug }));
  for (const [index, category] of categories.entries()) {
    assert.equal(categoryId(live, category.key), `server-category-${index}`);
    assert.equal(categoryId([], category.key), undefined, "missing categories never fall back to snapshot IDs");
  }
});

test("homepage initial products use bounded server pagination, not static prices or discount tiers", () => {
  const request = new URL(productsPath(), "https://market.example");
  assert.equal(request.pathname, "/products");
  assert.equal(request.searchParams.get("page"), "1");
  assert.equal(request.searchParams.get("limit"), "4");
  assert.equal(request.searchParams.has("category_id"), false);
  assert.equal(request.searchParams.has("price"), false);
  assert.equal(request.searchParams.has("quantity"), false);
});

test("homepage monetary labels format paise and INR consistently", () => {
  assert.equal(money(16.56), "₹16.56");
  assert.equal(money(8280), "₹8,280.00");
  assert.equal(money("16.56"), "₹16.56", "server decimal strings retain paise");
  assert.equal(money("16.56", "USD"), "$16.56");
});

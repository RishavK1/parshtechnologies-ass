import { test } from "node:test";
import assert from "node:assert/strict";
import { categories, money, previewPrice, products } from "../src/components/home/catalogue.ts";

test("homepage catalogue represents all six categories with two demonstration products each", () => {
  assert.equal(categories.length, 6);
  assert.equal(new Set(categories.map(category => category.key)).size, 6);
  assert.equal(new Set(products.map(product => product.id)).size, 12);
  for (const category of categories) assert.equal(products.filter(product => product.category === category.key).length, 2);
  for (const product of products) {
    assert.ok(Number.isFinite(product.basePrice) && product.basePrice > 0);
    assert.ok(product.description.length > 20);
    assert.match(product.id, /^[a-f0-9-]{36}$/);
  }
});

test("indicative homepage tiers match the existing hosted demonstration catalogue", () => {
  assert.equal(previewPrice(18, 100), 18);
  assert.equal(previewPrice(18, 490), 18);
  assert.equal(previewPrice(18, 500), 16.56);
  assert.equal(previewPrice(18, 990), 16.56);
  assert.equal(previewPrice(18, 1000), 15.3);
  assert.equal(previewPrice(6, 1000), 5.1);
  assert.equal(previewPrice(420, 1000), 357);
});

test("homepage monetary labels format paise and INR consistently", () => {
  assert.equal(money(16.56), "₹16.56");
  assert.equal(money(8280), "₹8,280.00");
});

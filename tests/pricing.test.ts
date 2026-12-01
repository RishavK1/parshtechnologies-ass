import { test } from "node:test";
import assert from "node:assert/strict";
import { calculatePrice } from "../src/server/pricing/calculate.ts";
import { decimalString, moneyString, roundDivide, units } from "../src/server/shared/money.ts";
import { configurationKey, validateConfiguration, validateProductOptions } from "../src/server/catalogue/configuration.ts";
import { checkContent } from "../src/server/files/storage.ts";

const input = {
  quantity: "100", moq: "100", packSize: "10",
  tiers: [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "500", unit_price: "9" }, { min_quantity: "1000", unit_price: "8" }],
  adjustments: [], taxBps: 1800, taxInclusive: false, commissionBps: 1000,
};

for (const [quantity, price] of [["100", "10.0000"], ["490", "10.0000"], ["500", "9.0000"], ["990", "9.0000"], ["1000", "8.0000"], ["1010", "8.0000"]]) {
  test(`tier boundary quantity=${quantity}`, () => assert.equal(calculatePrice({ ...input, quantity }).unit_price, price));
}
test("exclusive tax and commission use merchandise value", () => {
  const result = calculatePrice(input);
  assert.equal(result.subtotal, "1000.00");
  assert.equal(result.tax, "180.00");
  assert.equal(result.total, "1180.00");
  assert.equal(result.commission, "100.00");
  assert.equal(result.supplier_merchandise_payable, "1080.00");
});
test("inclusive tax is extracted, not added twice", () => {
  const result = calculatePrice({ ...input, taxInclusive: true, tiers: [{ min_quantity: "100", unit_price: "11.8" }] });
  assert.equal(result.total, "1180.00");
  assert.equal(result.tax, "180.00");
  assert.equal(result.subtotal, "1000.00");
});
test("inclusive/exclusive zero tax", () => {
  for (const inclusive of [false, true]) {
    const price = calculatePrice({ ...input, taxBps: 0, taxInclusive: inclusive });
    assert.equal(price.total, "1000.00");
    assert.equal(price.tax, "0.00");
  }
});
test("fractional unit quantities and option adjustments", () => {
  const result = calculatePrice({ ...input, quantity: "0.3", moq: "0.1", packSize: "0.1", taxBps: 0,
    tiers: [{ min_quantity: "0.1", unit_price: "0.1" }], adjustments: ["0.1"] });
  assert.equal(result.total, "0.06");
});
test("half-paise rounds up", () => {
  assert.equal(calculatePrice({ ...input, quantity: "1", moq: "1", packSize: "1", taxBps: 0,
    tiers: [{ min_quantity: "1", unit_price: "0.005" }] }).total, "0.01");
});
for (const [quantity, code] of [["90", "BELOW_MOQ"], ["101", "PACK_MULTIPLE"], ["0", "INVALID_QUANTITY"]]) {
  test(`reject ${code}`, () => assert.throws(() => calculatePrice({ ...input, quantity }), { code }));
}
for (const value of ["-1", "NaN", "Infinity", "1e2", "01", "0.00001", "10000000000", "", "1."]) {
  test(`invalid decimal ${JSON.stringify(value)}`, () => assert.throws(() => units(value)));
}
test("price overflow rejected", () => assert.throws(() => calculatePrice({
  ...input, quantity: "9999999990", tiers: [{ min_quantity: "100", unit_price: "9999999999" }],
}), { code: "TOTAL_TOO_LARGE" }));
test("missing tier rejected", () => assert.throws(() => calculatePrice({ ...input, tiers: [] }), { code: "NO_ELIGIBLE_TIER" }));
test("rate bounds rejected", () => assert.throws(() => calculatePrice({ ...input, taxBps: 10001 }), { code: "INVALID_RATE" }));
test("format helpers", () => {
  assert.equal(decimalString(units("1.23")), "1.2300");
  assert.equal(moneyString(123n), "1.23");
  assert.equal(roundDivide(5n, 2n), 3n);
});

const definitions = { size: { label: "Size", required: true, values: ["small", "large"] } };
test("valid configuration and stable configuration key", () => {
  validateConfiguration(definitions, { size: ["small"] }, [], { size: "small" });
  assert.equal(configurationKey({ size: "small", material: "kraft" }), configurationKey({ material: "kraft", size: "small" }));
});
for (const [selection, code] of [[{}, "MISSING_ATTRIBUTE"], [{ size: "invalid" }, "INVALID_ATTRIBUTE"], [{ size: "small", unknown: "x" }, "INVALID_ATTRIBUTE"]] as const) {
  test(`configuration rejects ${code} ${JSON.stringify(selection)}`, () => assert.throws(() =>
    validateConfiguration(definitions, { size: ["small"] }, [], selection), { code }));
}
test("excluded combination", () => assert.throws(() =>
  validateConfiguration(definitions, { size: ["small"] }, [{ size: "small" }], { size: "small" }), { code: "INVALID_COMBINATION" }));
test("invalid product options and adjustment", () => {
  assert.throws(() => validateProductOptions(definitions, {}, [], {}), { code: "MISSING_OPTIONS" });
  assert.throws(() => validateProductOptions(definitions, { size: ["small"] }, [], { size: { large: "1" } }), { code: "INVALID_ADJUSTMENT" });
});
test("file signature and type mismatch checks", () => {
  checkContent(Buffer.from("%PDF-1.7 demo"), "application/pdf");
  assert.throws(() => checkContent(Buffer.from("not a PDF!!!"), "application/pdf"), { code: "FILE_CONTENT_MISMATCH" });
  assert.throws(() => checkContent(Buffer.alloc(20), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), { code: "FILE_CONTENT_MISMATCH" });
});

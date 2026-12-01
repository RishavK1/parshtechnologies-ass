import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";
import { createLocalPaymentProvider, signature } from "../src/server/payments/provider.ts";
import { access } from "./helpers.ts";

export function phaseTwoApp() {
  const secret = "test-fixture-only-not-a-real-payment-secret-2026";
  const payment = createLocalPaymentProvider(secret);
  let time = new Date();
  const config = { ...readConfig(), paymentProvider: payment, clock: () => new Date(time) };
  if (config.environment !== "test" || !config.databaseUrl.endsWith("/pt_market_test")) throw new Error("Use only the isolated test database.");
  const app = createApp(config);
  async function api(method: string, path: string, actor = "buyer", body?: unknown, key: string | null = randomUUID()) {
    const response = await app.handle(new Request(`http://localhost/api/v1${path}`, {
      method, headers: {
        ...(actor ? { authorization: `Bearer ${access.tokens[actor]}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        ...(key ? { "idempotency-key": key } : {}),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    const result = await response.json();
    return { status: response.status, data: result.data, error: result.error };
  }
  async function address(buyer = "buyer") {
    const result = await api("POST", `/companies/${access.companies[buyer]}/addresses`, buyer, {
      label: "Phase two warehouse", line1: "1 Demo Road", city: "Pune", region: "Maharashtra", postal_code: "411001",
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    return result.data.id as string;
  }
  async function product(options: { stock?: string; price?: string; mode?: string; supplier?: string } = {}) {
    const supplier = options.supplier ?? "supplier";
    const category = await api("GET", `/categories/${access.categories.packaging}`, "");
    const result = await api("POST", "/supplier/products", supplier, {
      supplier_id: access.companies[supplier], category_id: access.categories.packaging, schema_id: category.data.schema.id,
      sku: `P2-${randomUUID()}`, name: "Phase two test boxes", tax_bps: 1800,
      allowed_options: { material: ["kraft", "plastic"], size: ["small", "large"] }, inventory_mode: options.mode ?? "product",
    });
    assert.equal(result.status, 200, JSON.stringify(result));
    const productId = result.data.id as string;
    assert.equal((await api("PUT", `/supplier/products/${productId}/tiers`, supplier, {
      tiers: [{ min_quantity: "100", unit_price: options.price ?? "10" }],
    })).status, 200);
    if ((options.mode ?? "product") !== "none") {
      const stock = await api("POST", `/supplier/products/${productId}/inventory-adjustments`, supplier, {
        delta: options.stock ?? "1000", reason: "Phase two fixture stock", request_key: randomUUID(),
        ...((options.mode ?? "product") === "configuration" ? { configuration: { material: "kraft", size: "small" } } : {}),
      });
      assert.equal(stock.status, 200, JSON.stringify(stock));
    }
    const published = await api("POST", `/supplier/products/${productId}/publish`, supplier);
    assert.equal(published.status, 200, JSON.stringify(published));
    return productId;
  }
  function line(productId: string, quantity = "100", size = "small") {
    return { product_id: productId, quantity, configuration: { material: "kraft", size } };
  }
  async function buy(productId: string, buyer = "buyer", quantity = "100") {
    const quote = await api("POST", "/direct-quotations", buyer, { buyer_id: access.companies[buyer], items: [line(productId, quantity)] });
    assert.equal(quote.status, 200, JSON.stringify(quote));
    const quotationId = quote.data.quotations[0].id;
    const accepted = await api("POST", `/direct-quotations/${quotationId}/accept`, buyer);
    assert.equal(accepted.status, 200, JSON.stringify(accepted));
    const delivery = await address(buyer);
    const checkout = await api("POST", "/checkouts", buyer, { acceptance_id: accepted.data.id, address_id: delivery });
    assert.equal(checkout.status, 200, JSON.stringify(checkout));
    return { ...checkout.data, quotation_id: quotationId };
  }
  async function start(checkoutId: string, buyer = "buyer") {
    const result = await api("POST", `/checkouts/${checkoutId}/payment`, buyer);
    assert.equal(result.status, 200, JSON.stringify(result));
    return result.data;
  }
  async function fund(checkoutId: string, buyer = "buyer", status: "captured" | "authorized" | "failed" = "captured") {
    const order = await start(checkoutId, buyer);
    const paymentId = `local_pay_${randomUUID()}`;
    payment.setPayment(order.provider_order_id, paymentId, status);
    const body = { checkout_id: checkoutId, order_id: order.provider_order_id, payment_id: paymentId,
      signature: signature(secret, `${order.provider_order_id}|${paymentId}`) };
    const result = await api("POST", "/payments/verify", buyer, body);
    return { ...result, body, providerOrder: order, paymentId };
  }
  return {
    ...app, api, payment, secret, product, address, line, buy, start, fund,
    advance(milliseconds: number) { time = new Date(time.getTime() + milliseconds); },
    setTime(date: Date) { time = date; },
    now() { return new Date(time); },
  };
}

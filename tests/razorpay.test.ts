import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRazorpayProvider } from "../src/server/payments/razorpay.ts";
import { signature } from "../src/server/payments/provider.ts";
import { notificationText } from "../src/server/jobs/notifications.ts";
import { sendEmail } from "../src/server/jobs/email.ts";
import type { Config } from "../src/server/config.ts";

const settings = { keyId: "rzp_test_fixture", keySecret: "test-secret-not-real", webhookSecret: "w".repeat(48) };
const receipt = randomUUID();
const order = { id: "order_fixture", receipt, amount: 118000, currency: "INR" };
test("Razorpay test adapter converts rupees precisely, looks up receipts and uses fixed HTTPS origin", async () => {
  const old = fetch; const calls: string[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push(String(url));
    assert.ok(String(url).startsWith("https://api.razorpay.com/v1/"));
    assert.equal(init?.redirect, "error");
    assert.ok(new Headers(init?.headers).get("authorization")?.startsWith("Basic "));
    if (init?.method === "POST") {
      assert.deepEqual(JSON.parse(String(init.body)), { amount: 118000, currency: "INR", receipt, partial_payment: false });
      return Response.json(order);
    }
    return Response.json({ items: [] });
  };
  try {
    assert.deepEqual(await createRazorpayProvider(settings).createOrder(receipt, "1180.00", "INR"), { id: order.id });
    assert.equal(calls.length, 2);
  } finally { globalThis.fetch = old; }
});
test("Razorpay recovery reuses an existing matching receipt without creating another order", async () => {
  const old = fetch;
  globalThis.fetch = async (_url, init) => {
    assert.equal(init?.method, "GET");
    return Response.json({ items: [order] });
  };
  try {
    const adapter = createRazorpayProvider(settings);
    assert.deepEqual(await adapter.createOrder(receipt, "1180", "INR"), { id: order.id });
    await assert.rejects(adapter.findOrder!(receipt, "1181", "INR"), { code: "PROVIDER_ORDER_CONFLICT" });
  } finally { globalThis.fetch = old; }
});
test("Razorpay rejects live keys, invalid signatures, unsafe IDs and too-small charges", async () => {
  assert.throws(() => createRazorpayProvider({ ...settings, keyId: "rzp_live_forbidden" }), { code: "PAYMENT_CONFIG" });
  const adapter = createRazorpayProvider(settings);
  adapter.verifyCallback("order_fixture", "pay_fixture", signature(settings.keySecret, "order_fixture|pay_fixture"));
  assert.throws(() => adapter.verifyCallback("order_fixture", "pay_fixture", "a".repeat(64)), { code: "INVALID_PAYMENT_SIGNATURE" });
  const bytes = Buffer.from('{"event":"payment.captured"}');
  adapter.verifyWebhook(bytes, signature(settings.webhookSecret, bytes));
  assert.throws(() => adapter.verifyWebhook(Buffer.from("changed"), signature(settings.webhookSecret, bytes)), { code: "INVALID_PAYMENT_SIGNATURE" });
  await assert.rejects(adapter.getPayment("../escape", "pay_fixture"), { code: "PAYMENT_ID" });
  await assert.rejects(adapter.createOrder(receipt, "0.50", "INR"), { code: "PAYMENT_AMOUNT" });
});
test("provider-authoritative payment response controls amount, order and capture status", async () => {
  const old = fetch;
  globalThis.fetch = async () => Response.json({ id: "pay_fixture", order_id: "order_fixture", amount: 12345, currency: "INR", status: "captured" });
  try {
    const adapter = createRazorpayProvider(settings);
    assert.equal((await adapter.getPayment("order_fixture", "pay_fixture")).amount, "123.45");
    await assert.rejects(adapter.getPayment("order_wrong", "pay_fixture"), { code: "PAYMENT_ORDER_MISMATCH" });
  } finally { globalThis.fetch = old; }
});
test("uncertain provider operations are not blindly retried and raw errors are sanitised", async () => {
  const old = fetch; let count = 0;
  globalThis.fetch = async () => { count++; throw new Error("private credential"); };
  try {
    await assert.rejects(createRazorpayProvider(settings).createOrder(receipt, "1180", "INR"), { code: "PAYMENT_PROVIDER_UNAVAILABLE" });
    assert.equal(count, 1);
  } finally { globalThis.fetch = old; }
});
test("real notifications omit the recording-only claim and SMTP input rejects header injection", async () => {
  assert.ok(notificationText("order.confirmed", "reference", true)?.body.includes("test mode"));
  assert.equal(notificationText("order.confirmed", "reference", true)?.body.includes("recorded locally"), false);
  const config = { smtp: { user: "test@gmail.com", password: "a".repeat(16) } } as Config;
  await assert.rejects(sendEmail(config, { to: "test@gmail.com", subject: "Hello\r\nBcc: other@example.com",
    text: "hello", messageId: "<test@gmail.com>" }), { code: "EMAIL_RECIPIENT_INVALID" });
  await assert.rejects(sendEmail(config, { to: "test@pt-market.example", subject: "Hello",
    text: "hello", messageId: "<test@gmail.com>" }), { code: "EMAIL_RECIPIENT_INVALID" });
});

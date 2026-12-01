import { z } from "zod";
import type { PaymentProvider } from "./provider.ts";
import { signature } from "./provider.ts";
import { ApiError, requireValue } from "../shared/errors.ts";
import { timingSafeEqual } from "node:crypto";
import { paise } from "../commerce/prices.ts";

const orderSchema = z.object({
  id: z.string().regex(/^order_[A-Za-z0-9]+$/), receipt: z.string(),
  amount: z.number().int().nonnegative().safe(), currency: z.string(),
});
function verify(secret: string, value: string | Uint8Array, supplied: string) {
  requireValue(/^[a-f0-9]{64}$/.test(supplied) &&
    timingSafeEqual(Buffer.from(signature(secret, value)), Buffer.from(supplied)),
  401, "INVALID_PAYMENT_SIGNATURE", "Payment signature verification failed.");
}

export function createRazorpayProvider(settings: { keyId: string; keySecret: string; webhookSecret: string }): PaymentProvider {
  requireValue(/^rzp_test_[A-Za-z0-9]+$/.test(settings.keyId) && settings.keySecret.length >= 12 &&
    settings.webhookSecret.length >= 32, 503, "PAYMENT_CONFIG", "Only properly configured Razorpay Test Mode is allowed.");
  async function request(path: string, body?: unknown) {
    let response: Response;
    try {
      response = await fetch(`https://api.razorpay.com/v1${path}`, {
        method: body === undefined ? "GET" : "POST", redirect: "error", cache: "no-store",
        headers: { authorization: `Basic ${Buffer.from(`${settings.keyId}:${settings.keySecret}`).toString("base64")}`,
          "content-type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(10000),
      });
    } catch { throw new ApiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Provider response is uncertain; do not create another payment."); }
    if (!response.ok) throw new ApiError(response.status >= 500 || response.status === 429 ? 503 : 409,
      "PAYMENT_PROVIDER_REJECTED", "The provider could not confirm this operation. Review the saved attempt.");
    try { return await response.json(); }
    catch { throw new ApiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Provider returned an invalid response."); }
  }
  async function findOrder(receipt: string, amount: string, currency: string) {
    const collection = z.object({ items: z.array(orderSchema) }).parse(
      await request(`/orders?receipt=${encodeURIComponent(receipt)}&count=100`));
    const matches = collection.items.filter(order => order.receipt === receipt);
    requireValue(matches.length <= 1, 409, "PROVIDER_ORDER_CONFLICT", "Multiple provider orders require reconciliation.");
    const order = matches[0];
    if (order) requireValue(order.amount === Number(paise(amount)) && order.currency === currency,
      409, "PROVIDER_ORDER_CONFLICT", "Provider receipt has different payment terms.");
    return order ? { id: order.id } : null;
  }
  return {
    kind: "razorpay",
    findOrder,
    async createOrder(receipt, amount, currency) {
      requireValue(/^[a-f0-9-]{36}$/.test(receipt) && currency === "INR", 422, "PAYMENT_TERMS", "Invalid payment terms.");
      const units = paise(amount);
      requireValue(units >= 100n && units <= BigInt(Number.MAX_SAFE_INTEGER), 422, "PAYMENT_AMOUNT", "Gateway payments must be at least INR 1.");
      const existing = await findOrder(receipt, amount, currency);
      if (existing) return existing;
      const order = orderSchema.parse(await request("/orders", {
        amount: Number(units), currency, receipt, partial_payment: false,
      }));
      requireValue(order.receipt === receipt && order.amount === Number(units) && order.currency === currency,
        409, "PROVIDER_ORDER_CONFLICT", "Provider returned different payment terms.");
      return { id: order.id };
    },
    async getPayment(orderId, paymentId) {
      requireValue(/^order_[A-Za-z0-9]+$/.test(orderId) && /^pay_[A-Za-z0-9]+$/.test(paymentId),
        422, "PAYMENT_ID", "Use valid provider identifiers.");
      const payment = z.object({
        id: z.string(), order_id: z.string(), amount: z.number().int().nonnegative().safe(),
        currency: z.string(), status: z.enum(["authorized", "captured", "failed"]),
      }).parse(await request(`/payments/${encodeURIComponent(paymentId)}`));
      requireValue(payment.id === paymentId && payment.order_id === orderId, 409, "PAYMENT_ORDER_MISMATCH", "Payment does not belong to this order.");
      const value = BigInt(payment.amount);
      return { ...payment, amount: `${value / 100n}.${String(value % 100n).padStart(2, "0")}` };
    },
    verifyCallback(orderId, paymentId, supplied) { verify(settings.keySecret, `${orderId}|${paymentId}`, supplied); },
    verifyWebhook(raw, supplied) { verify(settings.webhookSecret, raw, supplied); },
  };
}

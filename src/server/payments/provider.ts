import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ApiError, parse, requireValue } from "../shared/errors.ts";

export type ProviderPayment = {
  id: string; order_id: string; amount: string; currency: string;
  status: "authorized" | "captured" | "failed";
};
export interface PaymentProvider {
  kind: "local-test" | "razorpay";
  createOrder(receipt: string, amount: string, currency: string): Promise<{ id: string }>;
  findOrder?(receipt: string, amount: string, currency: string): Promise<{ id: string } | null>;
  getPayment(orderId: string, paymentId: string): Promise<ProviderPayment>;
  verifyCallback(orderId: string, paymentId: string, signature: string): void;
  verifyWebhook(raw: Uint8Array, signature: string): void;
}
export function signature(secret: string, value: string | Uint8Array) {
  return createHmac("sha256", secret).update(value).digest("hex");
}
function verify(expected: string, supplied: string) {
  requireValue(/^[a-f0-9]{64}$/.test(supplied) && timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)),
    401, "INVALID_PAYMENT_SIGNATURE", "Payment signature verification failed.");
}

// Test harness controls this object directly. There is intentionally no HTTP
// endpoint that lets a browser mark a payment captured.
export function createLocalPaymentProvider(secret: string) {
  requireValue(secret.length >= 32, 500, "PAYMENT_CONFIG", "Use a sufficiently long local payment secret.");
  const orders = new Map<string, { amount: string; currency: string }>();
  const payments = new Map<string, ProviderPayment>();
  return {
    kind: "local-test" as const,
    async createOrder(receipt: string, amount: string, currency: string) {
      const id = `local_order_${receipt}`;
      const previous = orders.get(id);
      requireValue(!previous || (previous.amount === amount && previous.currency === currency), 409, "PROVIDER_ORDER_CONFLICT", "Receipt was used for different payment terms.");
      orders.set(id, { amount, currency });
      return { id };
    },
    async getPayment(orderId: string, paymentId: string) {
      const payment = payments.get(paymentId);
      requireValue(payment?.order_id === orderId, 409, "PAYMENT_NOT_CONFIRMED", "The provider has not confirmed this payment.");
      return { ...payment };
    },
    verifyCallback(orderId: string, paymentId: string, supplied: string) { verify(signature(secret, `${orderId}|${paymentId}`), supplied); },
    verifyWebhook(raw: Uint8Array, supplied: string) { verify(signature(secret, raw), supplied); },
    setPayment(orderId: string, paymentId: string, status: ProviderPayment["status"]) {
      const order = orders.get(orderId);
      if (!order) throw new Error("Create the test provider order first.");
      payments.set(paymentId, { id: paymentId, order_id: orderId, ...order, status });
    },
  };
}

export function provider(config: { paymentProvider?: PaymentProvider; environment: string }) {
  const result = config.paymentProvider;
  if (!result) throw new ApiError(503, "PAYMENTS_NOT_CONNECTED", "No payment provider is connected.");
  requireValue(!(result.kind === "local-test" && (config.environment === "production" || process.env.NODE_ENV === "production")),
    503, "TEST_PAYMENTS_PROHIBITED", "The local payment adapter cannot run in production.");
  return result;
}
export async function callProvider<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); }
  catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Payment provider is unavailable. The saved attempt can be retried.");
  }
}
export const callbackInput = z.object({
  checkout_id: z.uuid(),
  order_id: z.string().min(1).max(150), payment_id: z.string().min(1).max(150), signature: z.string().max(128),
}).strict();
export function webhookInput(raw: Uint8Array) {
  let json: unknown;
  try { json = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)); }
  catch { throw new ApiError(400, "INVALID_JSON", "Invalid webhook JSON."); }
  return parse(z.object({
    event: z.enum(["payment.captured", "payment.failed", "payment.authorized"]),
    payload: z.object({ payment: z.object({ entity: z.object({
      id: z.string().min(1).max(150), order_id: z.string().min(1).max(150),
    }) }) }),
  }), json);
}

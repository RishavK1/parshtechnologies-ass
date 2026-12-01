import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { adminOnly, signedIn } from "../auth.ts";
import { checkout, checkExpiry, finaliseOrder } from "../checkout/service.ts";
import { buyerAccess, event, hideFinancials } from "../commerce/shared.ts";
import { paise } from "../commerce/prices.ts";
import type { Context, Route } from "../http/router.ts";
import { readBytes, route } from "../http/router.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { callbackInput, callProvider, provider, webhookInput } from "./provider.ts";
import type { ProviderPayment } from "./provider.ts";

async function paymentContext(ctx: Context) {
  // Only called after provider signature/identity verification, never from user input.
  await ctx.db.query("SELECT set_config('request.jwt.claims',$1,true)", [
    JSON.stringify({ sub: ctx.actor?.id ?? null, internal: "payments" }),
  ]);
}
async function reconcile(ctx: Context, checkoutId: string, reason: string) {
  await ctx.db.query("SELECT market_private.reconcile_payment($1,$2)", [checkoutId, reason]);
}

async function applyPayment(ctx: Context, payment: ProviderPayment, eventKey: string, bodyHash: string) {
  const initial = await one(ctx.db, "SELECT checkout_id FROM market.payment_attempts WHERE provider_order_id=$1", [payment.order_id]);
  const row = await checkout(ctx, initial.checkout_id);
  const attempt = await one(ctx.db, "SELECT * FROM market.payment_attempts WHERE checkout_id=$1 FOR UPDATE", [row.id]);
  requireValue(payment.order_id === attempt.provider_order_id && payment.currency === attempt.currency &&
    paise(payment.amount) === paise(attempt.amount), 409, "PAYMENT_AMOUNT_MISMATCH", "Provider amount, currency or order does not match.");
  const previous = (await ctx.db.query("SELECT * FROM market.payment_events WHERE event_key=$1", [eventKey])).rows[0];
  if (previous) {
    requireValue(previous.body_hash === bodyHash && previous.payment_id === attempt.id, 409, "EVENT_CONFLICT", "This event ID was used for different payment data.");
    const order = (await ctx.db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id])).rows[0];
    return { state: row.state, checkout_id: row.id, order_id: order?.id ?? null, replayed: true };
  }
  await ctx.db.query("INSERT INTO market.payment_events(event_key,body_hash,payment_id,kind) VALUES($1,$2,$3,$4)", [eventKey, bodyHash, attempt.id, `${payment.status}:${payment.id}`]);
  if (attempt.state === "captured") {
    if (payment.status === "captured" && attempt.provider_payment_id !== payment.id) {
      await reconcile(ctx, row.id, `Additional captured payment ${payment.id}; manual refund review required`);
    }
    const order = (await ctx.db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id])).rows[0];
    return { state: row.state, order_id: order?.id ?? null, replayed: false };
  }
  if (payment.status === "captured") {
    await ctx.db.query("UPDATE market.payment_attempts SET state='captured',provider_payment_id=$2 WHERE id=$1", [attempt.id, payment.id]);
    if (row.state === "confirmed" && row.funding !== "gateway") {
      await reconcile(ctx, row.id, `Gateway capture ${payment.id} after ${row.funding} confirmation; manual refund review required`);
      return { state: "reconciliation", checkout_id: row.id };
    }
    return finaliseOrder(ctx, row, "gateway");
  }
  // An old failure cannot undo a known authorisation/capture.
  if (!(attempt.state === "authorized" && payment.status === "failed")) {
    await ctx.db.query("UPDATE market.payment_attempts SET state=$2,provider_payment_id=$3 WHERE id=$1", [attempt.id, payment.status, payment.id]);
  }
  await event(ctx.db, `payment.${payment.status}`, attempt.id, { checkout_id: row.id }, payment.id);
  return { checkout_id: row.id, state: row.state, payment_state: payment.status, order_id: null };
}

export const paymentRoutes: Route[] = [
  route("POST", "/checkouts/:checkoutId/payment", "verified-buyer-approver", "Durably initiate one provider order per checkout", async ctx => {
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    await buyerAccess(ctx, row.buyer_id, true);
    const adapter = provider(ctx.config);
    const current = await checkExpiry(ctx, row);
    if (current.state === "expired") return hideFinancials(current);
    requireValue(current.state === "pending" && current.funding === "none", 409, "CHECKOUT_STATE", "This checkout cannot start a gateway payment.");
    requireValue(paise(row.snapshot.total) > 0n, 409, "ZERO_TOTAL", "Use explicit no-payment confirmation.");
    let attempt = (await ctx.db.query("SELECT * FROM market.payment_attempts WHERE checkout_id=$1", [row.id])).rows[0];
    if (!attempt) {
      const paymentId = randomUUID();
      attempt = await one(ctx.db, `INSERT INTO market.payment_attempts(id,checkout_id,provider_order_id,amount)
        VALUES($1,$2,$3,$4) RETURNING *`, [paymentId, row.id, `pending_${paymentId}`, row.snapshot.total]);
    }
    if (!attempt.provider_order_id.startsWith("pending_")) return {
      payment_attempt_id: attempt.id, checkout_id: row.id, provider_order_id: attempt.provider_order_id,
      amount: row.snapshot.total, currency: "INR", mode: adapter.kind,
      ...(ctx.config.razorpay ? { key_id: ctx.config.razorpay.keyId } : {}),
    };
    const attemptId = attempt.id as string;
    // Commit the intent first. Provider timeout leaves a durable retriable intent.
    ctx.afterCommit(async () => {
      let created: { id: string };
      try {
        if (adapter.kind === "razorpay") {
          // Serialise the start flag before any external call, across processes.
          const first = await ctx.withTransaction(async db => {
            const latest = await one(db, "SELECT * FROM market.payment_attempts WHERE id=$1 FOR UPDATE", [attemptId]);
            if (latest.provider_creation_started_at) return false;
            await db.query("UPDATE market.payment_attempts SET provider_creation_started_at=now() WHERE id=$1", [attemptId]);
            return true;
          });
          if (!first) {
            const found = await callProvider(() => adapter.findOrder!(attemptId, row.snapshot.total, "INR"));
            requireValue(found, 409, "PAYMENT_INITIATION_UNCERTAIN", "Payment creation is in progress or uncertain. Reconcile the existing receipt; do not create a new order.");
            created = found;
          } else created = await callProvider(() => adapter.createOrder(attemptId, row.snapshot.total, "INR"));
        } else created = await callProvider(() => adapter.createOrder(attemptId, row.snapshot.total, "INR"));
      } catch (error) {
        await ctx.withTransaction(db => db.query("SELECT market_private.reconcile_payment($1,$2)",
          [row.id, `Provider order initiation uncertain for receipt ${attemptId}; reconcile before settlement`]));
        throw error;
      }
      return ctx.withTransaction(async db => {
        const latest = await one(db, "SELECT * FROM market.payment_attempts WHERE id=$1 FOR UPDATE", [attemptId]);
        requireValue(latest.provider_order_id.startsWith("pending_") || latest.provider_order_id === created.id,
          409, "PROVIDER_ORDER_CONFLICT", "Provider returned inconsistent order identity; reconcile before retrying.");
        await db.query("UPDATE market.payment_attempts SET provider_order_id=$2 WHERE id=$1", [attemptId, created.id]);
        return { payment_attempt_id: attemptId, checkout_id: row.id, provider_order_id: created.id,
          amount: row.snapshot.total, currency: "INR", mode: adapter.kind,
          ...(ctx.config.razorpay ? { key_id: ctx.config.razorpay.keyId } : {}) };
      });
    });
    return { state: "initiating", payment_attempt_id: attemptId };
  }),
  route("POST", "/payments/verify", "verified-buyer-approver", "Verify callback and server-side provider payment state", async ctx => {
    signedIn(ctx.actor);
    const body = await ctx.body(callbackInput);
    const row = await checkout(ctx, body.checkout_id, false);
    await buyerAccess(ctx, row.buyer_id, true);
    const attempt = await one(ctx.db, "SELECT * FROM market.payment_attempts WHERE checkout_id=$1", [row.id]);
    requireValue(attempt.provider_order_id === body.order_id, 409, "PAYMENT_ORDER_MISMATCH", "Payment order does not match checkout.");
    const adapter = provider(ctx.config);
    adapter.verifyCallback(body.order_id, body.payment_id, body.signature);
    const payment = await callProvider(() => adapter.getPayment(body.order_id, body.payment_id));
    await paymentContext(ctx);
    return applyPayment(ctx, payment, `callback:${payment.id}:${payment.status}`, createHash("sha256").update(`${payment.order_id}:${payment.id}:${payment.status}`).digest("hex"));
  }),
  route("POST", "/webhooks/razorpay", "provider-signature", "Signed raw-body payment event boundary", async ctx => {
    const supplied = ctx.request.headers.get("x-razorpay-signature");
    requireValue(supplied, 401, "PAYMENT_SIGNATURE_REQUIRED", "A provider signature is required.");
    const adapter = provider(ctx.config);
    const raw = await readBytes(ctx.request, 256 * 1024);
    adapter.verifyWebhook(raw, supplied);
    const message = webhookInput(raw);
    const eventId = parse(z.string().regex(/^[A-Za-z0-9_-]{8,150}$/), ctx.request.headers.get("x-razorpay-event-id"));
    const entity = message.payload.payment.entity;
    const payment = await callProvider(() => adapter.getPayment(entity.order_id, entity.id));
    await paymentContext(ctx);
    return applyPayment(ctx, payment, `webhook:${eventId}`, createHash("sha256").update(raw).digest("hex"));
  }),
  route("GET", "/admin/payment-reconciliations", "admin", "Manual payment discrepancy queue", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT * FROM market.payment_reconciliations ORDER BY id", [], ctx.query);
  }),
  route("POST", "/admin/payment-reconciliations/:caseId/resolve", "admin", "Record an evidence-backed manual resolution, not a fake refund", async ctx => {
    const actor = adminOnly(ctx.actor);
    const body = await ctx.body(z.object({ resolution: z.string().trim().min(10).max(3000) }).strict());
    const row = await one(ctx.db, "SELECT * FROM market.payment_reconciliations WHERE id=$1 FOR UPDATE", [param(ctx, "caseId")]);
    requireValue(row.state === "open", 409, "ALREADY_RESOLVED", "This case has already been resolved.");
    await ctx.db.query("UPDATE market.payment_reconciliations SET state='resolved',resolution=$2,resolved_by=$3 WHERE id=$1", [row.id, body.resolution, actor.id]);
    await event(ctx.db, "payment.reconciled", row.id, { resolved_by: actor.id, resolution: body.resolution });
    return { id: row.id, state: "resolved", note: "Manual evidence recorded; no external refund or transfer performed." };
  }),
];

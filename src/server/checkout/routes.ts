import { z } from "zod";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { adminOnly, signedIn, supplierCompany } from "../auth.ts";
import { buyerAccess, command, event, hideFinancials, now, partyAccess } from "../commerce/shared.ts";
import { linesInput, makeSnapshot, paise } from "../commerce/prices.ts";
import { basisPoints, moneyInput, id } from "../shared/validation.ts";
import { one, param } from "../shared/queries.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { checkExpiry, checkout, finaliseOrder, releaseCheckout, validateAcceptedItems } from "./service.ts";

export const checkoutRoutes: Route[] = [
  route("GET", "/supplier/terms", "supplier-owner", "Read own configured delivery charges", async ctx => {
    const supplierId = parse(id, ctx.query.company_id);
    await supplierCompany(ctx.db, ctx.actor, supplierId);
    return (await ctx.db.query("SELECT * FROM market.supplier_terms WHERE supplier_id=$1", [supplierId])).rows[0]
      ?? { supplier_id: supplierId, delivery_fee: "0.00", delivery_tax_bps: 0 };
  }),
  route("PUT", "/supplier/terms", "supplier-owner", "Configure disclosed delivery charges", async ctx => {
    const body = await ctx.body(z.object({ supplier_id: id, delivery_fee: moneyInput, delivery_tax_bps: basisPoints }).strict());
    await supplierCompany(ctx.db, ctx.actor, body.supplier_id);
    requireValue(/^\d+(\.\d{1,2})?$/.test(body.delivery_fee), 422, "DELIVERY_PRECISION", "Delivery charges support paise precision.");
    return one(ctx.db, `INSERT INTO market.supplier_terms VALUES($1,$2,$3) ON CONFLICT(supplier_id)
      DO UPDATE SET delivery_fee=$2,delivery_tax_bps=$3 RETURNING *`, [body.supplier_id, body.delivery_fee, body.delivery_tax_bps]);
  }),
  route("POST", "/direct-quotations", "verified-buyer-approver", "Freeze cart lines into separate supplier quotations", async ctx => {
    const body = await ctx.body(z.object({ buyer_id: id, items: linesInput }).strict());
    await buyerAccess(ctx, body.buyer_id, true);
    return command(ctx, "direct-quotations", body, async () => {
      const grouped = new Map<string, typeof body.items>();
      for (const line of body.items) {
        const product = await one(ctx.db, "SELECT supplier_id FROM market.products WHERE id=$1 AND state='published'", [line.product_id]);
        grouped.set(product.supplier_id, [...(grouped.get(product.supplier_id) ?? []), line]);
      }
      const quotations = [];
      for (const [supplierId, lines] of grouped) {
        const snapshot = await makeSnapshot(ctx, body.buyer_id, lines);
        quotations.push(await one(ctx.db, `INSERT INTO market.direct_quotations(buyer_id,supplier_id,snapshot,expires_at)
          VALUES($1,$2,$3,$4) RETURNING *`, [body.buyer_id, supplierId, JSON.stringify(snapshot), new Date(now(ctx).getTime() + (ctx.config.offerLifetimeMs ?? 604800000))]));
      }
      return hideFinancials({ quotations });
    });
  }),
  route("GET", "/direct-quotations/:quotationId", "buyer/supplier-member", "Read frozen list-price terms", async ctx => {
    signedIn(ctx.actor);
    const row = await one(ctx.db, "SELECT * FROM market.direct_quotations WHERE id=$1", [param(ctx, "quotationId")]);
    const side = await partyAccess(ctx, row.buyer_id, row.supplier_id);
    return side === "buyer" ? hideFinancials(row) : row;
  }),
  route("POST", "/direct-quotations/:quotationId/accept", "verified-buyer-approver", "Explicitly accept frozen list-price terms", async ctx => {
    const quotationId = param(ctx, "quotationId");
    const row = await one(ctx.db, "SELECT * FROM market.direct_quotations WHERE id=$1", [quotationId]);
    await buyerAccess(ctx, row.buyer_id, true);
    return command(ctx, `accept-quotation:${quotationId}`, {}, async () => {
      await ctx.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,29))", [`quotation:${quotationId}`]);
      const old = (await ctx.db.query("SELECT * FROM market.commercial_acceptances WHERE quotation_id=$1", [quotationId])).rows[0];
      if (old) return old;
      requireValue(new Date(row.expires_at).getTime() > now(ctx).getTime(), 409, "QUOTATION_EXPIRED", "This quotation expired.");
      return one(ctx.db, `INSERT INTO market.commercial_acceptances(buyer_id,supplier_id,quotation_id,accepted_by,accepted_at)
        VALUES($1,$2,$3,$4,$5) RETURNING *`, [row.buyer_id, row.supplier_id, quotationId, ctx.actor!.id, now(ctx)]);
    });
  }),
  route("POST", "/checkouts", "verified-buyer-approver", "Reserve stock for accepted exact terms", async ctx => {
    const body = await ctx.body(z.object({ acceptance_id: id, address_id: id }).strict());
    const accepted = await one(ctx.db, "SELECT * FROM market.commercial_acceptances WHERE id=$1", [body.acceptance_id]);
    await buyerAccess(ctx, accepted.buyer_id, true);
    return command(ctx, "checkout", body, async () => {
      await ctx.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,29))", [`acceptance:${accepted.id}`]);
      const old = (await ctx.db.query("SELECT * FROM market.checkouts WHERE acceptance_id=$1", [accepted.id])).rows[0];
      if (old) {
        requireValue(old.address_snapshot.id === body.address_id, 409, "CHECKOUT_ADDRESS_FIXED", "This acceptance already has a checkout with a fixed delivery address.");
        return hideFinancials(await checkExpiry(ctx, old));
      }
      const source = accepted.offer_id
        ? await one(ctx.db, "SELECT snapshot,expires_at FROM market.offer_versions WHERE id=$1", [accepted.offer_id])
        : await one(ctx.db, "SELECT snapshot,expires_at FROM market.direct_quotations WHERE id=$1", [accepted.quotation_id]);
      requireValue(new Date(source.expires_at).getTime() > now(ctx).getTime(), 409, "TERMS_EXPIRED", "Accepted terms expired before checkout.");
      await validateAcceptedItems(ctx, source.snapshot);
      const supplier = await one(ctx.db, "SELECT market_private.business_ready($1) AS ready", [accepted.supplier_id]);
      requireValue(supplier.ready, 409, "SUPPLIER_UNAVAILABLE", "The supplier is no longer available.");
      const address = await one(ctx.db, "SELECT * FROM market.addresses WHERE id=$1 AND company_id=$2 AND NOT archived", [body.address_id, accepted.buyer_id]);
      const result = await one(ctx.db, `INSERT INTO market.checkouts(acceptance_id,buyer_id,supplier_id,initiated_by,snapshot,address_snapshot,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [accepted.id, accepted.buyer_id, accepted.supplier_id, ctx.actor!.id,
        JSON.stringify(source.snapshot), JSON.stringify(address), new Date(Math.min(new Date(source.expires_at).getTime(), now(ctx).getTime() + (ctx.config.holdLifetimeMs ?? 1800000)))]);
      await ctx.db.query("SELECT market_private.reserve_stock($1,$2)", [result.id, now(ctx)]);
      await event(ctx.db, "checkout.created", result.id, { checkout_id: result.id });
      return hideFinancials(result);
    });
  }),
  route("GET", "/checkouts/:checkoutId", "buyer/supplier-member", "Checkout state and lazy expiry", async ctx => {
    signedIn(ctx.actor);
    let row = await checkout(ctx, param(ctx, "checkoutId"));
    const side = await partyAccess(ctx, row.buyer_id, row.supplier_id);
    row = await checkExpiry(ctx, row);
    return side === "buyer" ? hideFinancials(row) : row;
  }),
  route("POST", "/checkouts/:checkoutId/cancel", "verified-buyer-approver", "Cancel unpaid checkout and release stock", async ctx => {
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    await buyerAccess(ctx, row.buyer_id, true);
    const payment = (await ctx.db.query("SELECT state FROM market.payment_attempts WHERE checkout_id=$1", [row.id])).rows[0];
    requireValue(!payment || !["authorized", "captured"].includes(payment.state), 409, "PAYMENT_IN_PROGRESS", "Resolve the payment before cancelling.");
    requireValue(["pending", "expired", "cancelled"].includes(row.state), 409, "CHECKOUT_STATE", "Use the order cancellation workflow.");
    return hideFinancials(await releaseCheckout(ctx, row, "cancelled"));
  }),
  route("POST", "/checkouts/:checkoutId/bank-transfer", "verified-buyer-approver", "Record an unconfirmed bank-transfer reference", async ctx => {
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    await buyerAccess(ctx, row.buyer_id, true);
    requireValue(paise(row.snapshot.total) > 0n, 409, "ZERO_TOTAL", "Use explicit no-payment confirmation.");
    const body = await ctx.body(z.object({ reference: z.string().trim().min(3).max(200) }).strict());
    const current = await checkExpiry(ctx, row);
    if (current.state === "expired") return hideFinancials(current);
    requireValue(current.state === "pending" && current.funding === "none", 409, "CHECKOUT_STATE", "This checkout cannot accept a transfer reference.");
    return one(ctx.db, "UPDATE market.checkouts SET transfer_reference=$2 WHERE id=$1 RETURNING id,state,transfer_reference", [row.id, body.reference]);
  }),
  route("POST", "/admin/checkouts/:checkoutId/confirm-bank-transfer", "admin", "Confirm full demo bank transfer with evidence", async ctx => {
    adminOnly(ctx.actor);
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    requireValue(paise(row.snapshot.total) > 0n, 409, "ZERO_TOTAL", "Use explicit no-payment confirmation.");
    const body = await ctx.body(z.object({ amount: moneyInput, evidence: z.string().trim().min(3).max(2000) }).strict());
    return command(ctx, `bank-confirm:${row.id}`, body, async () => {
      requireValue(["pending", "expired", "cancelled"].includes(row.state) && row.transfer_reference && paise(body.amount) === paise(row.snapshot.total),
        409, "TRANSFER_CONFIRMATION", "An unconfirmed transfer and exact full amount are required.");
      const payment = (await ctx.db.query("SELECT state FROM market.payment_attempts WHERE checkout_id=$1", [row.id])).rows[0];
      requireValue(!payment || payment.state === "failed", 409, "PAYMENT_IN_PROGRESS", "Resolve the gateway payment before confirming a transfer.");
      await event(ctx.db, "bank_transfer.confirmed", row.id, { approved_by: ctx.actor!.id, amount: body.amount, evidence: body.evidence });
      return finaliseOrder(ctx, row, "bank_transfer");
    });
  }),
  route("POST", "/admin/checkouts/:checkoutId/credit-approval", "admin", "Approve full-value credit with evidence", async ctx => {
    adminOnly(ctx.actor);
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    requireValue(paise(row.snapshot.total) > 0n, 409, "ZERO_TOTAL", "Use explicit no-payment confirmation.");
    const body = await ctx.body(z.object({ amount: moneyInput, evidence: z.string().trim().min(3).max(2000) }).strict());
    const current = await checkExpiry(ctx, row);
    if (current.state === "expired") return hideFinancials(current);
    return command(ctx, `credit:${row.id}`, body, async () => {
      requireValue(row.state === "pending" && paise(body.amount) === paise(row.snapshot.total), 409, "CREDIT_AMOUNT", "Approve the full pending checkout amount.");
      const payment = (await ctx.db.query("SELECT state FROM market.payment_attempts WHERE checkout_id=$1", [row.id])).rows[0];
      requireValue(!payment || payment.state === "failed", 409, "PAYMENT_IN_PROGRESS", "Resolve the gateway payment before using credit.");
      await ctx.db.query("INSERT INTO market.credit_approvals VALUES($1,$2,$3,$4)", [row.id, ctx.actor!.id, body.amount, body.evidence]);
      return finaliseOrder(ctx, row, "credit");
    });
  }),
  route("POST", "/checkouts/:checkoutId/confirm-no-payment", "verified-buyer-approver", "Explicit confirmation for a zero-total order", async ctx => {
    const row = await checkout(ctx, param(ctx, "checkoutId"));
    await buyerAccess(ctx, row.buyer_id, true);
    requireValue(paise(row.snapshot.total) === 0n, 409, "PAYMENT_REQUIRED", "This checkout requires confirmed funding.");
    const current = await checkExpiry(ctx, row);
    if (current.state === "expired") return hideFinancials(current);
    requireValue(["pending", "confirmed"].includes(current.state), 409, "CHECKOUT_STATE", "This checkout is closed.");
    return finaliseOrder(ctx, current, "no_payment_required");
  }),
];

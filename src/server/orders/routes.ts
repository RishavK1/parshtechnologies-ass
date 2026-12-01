import { z } from "zod";
import { route } from "../http/router.ts";
import type { Context, Route } from "../http/router.ts";
import { companyAccess, signedIn, supplierCompany } from "../auth.ts";
import { buyerAccess, companyId, event, hash, hideFinancials, partyAccess, scopedOrder } from "../commerce/shared.ts";
import { priceLine, linesInput } from "../commerce/prices.ts";
import type { LineSnapshot } from "../commerce/prices.ts";
import { cart, addCartLine } from "../buying/routes.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { dateTime, id } from "../shared/validation.ts";
import { parse, requireValue, safeError } from "../shared/errors.ts";
import { configurationKey } from "../catalogue/configuration.ts";
import { units } from "../shared/money.ts";

async function reorderPreview(ctx: Context, orderId: string) {
  const { order, side } = await scopedOrder(ctx, orderId);
  requireValue(side === "buyer", 403, "BUYER_REQUIRED", "Only the buyer may reorder.");
  await buyerAccess(ctx, order.buyer_id);
  const items = [];
  for (const previous of order.snapshot.items as LineSnapshot[]) {
    try {
      const current = await priceLine(ctx, previous);
      const stock = current.inventory_mode === "none" ? null : await one(ctx.db,
        "SELECT market_private.available_stock($1,$2)::text AS available", [current.product_id, current.stock_key]);
      const available = stock?.available ?? (current.inventory_mode === "none" ? null : "0");
      items.push({ product_id: previous.product_id, configuration: previous.configuration, quantity: previous.quantity,
        valid: available === null || units(available) >= units(current.quantity),
        price_changed: current.unit_price !== previous.unit_price || current.total !== previous.total,
        current: hideFinancials(current), available_quantity: available });
    } catch (error) {
      const safe = safeError(error);
      if (safe.status >= 500) throw error;
      items.push({ product_id: previous.product_id, configuration: previous.configuration, quantity: previous.quantity,
        valid: false, error: { code: safe.code, message: safe.message } });
    }
  }
  return { order_id: order.id, buyer_id: order.buyer_id, items, preview_hash: hash(items) };
}

export const orderRoutes: Route[] = [
  route("GET", "/orders", "buyer/supplier-member/admin", "Searchable scoped order database", async ctx => {
    signedIn(ctx.actor);
    const filters = parse(z.object({
      status: z.enum(["order", "packed", "shipped", "delivered", "settled", "cancelled"]).optional(),
      company_id: id.optional(), buyer_id: id.optional(), supplier_id: id.optional(), category_id: id.optional(),
      date_from: dateTime.optional(), date_to: dateTime.optional(), archived: z.enum(["true", "false"]).optional(),
    }), ctx.query);
    requireValue(!filters.date_from || !filters.date_to || Date.parse(filters.date_from) <= Date.parse(filters.date_to), 422, "DATE_RANGE", "Start date must not follow end date.");
    const company = filters.company_id ? await companyAccess(ctx.db, ctx.actor, filters.company_id) : null;
    const results = await paginate(ctx.db, `SELECT o.* FROM market.orders o
      WHERE ($1::text IS NULL OR o.state=$1) AND ($2::uuid IS NULL OR buyer_id=$2) AND ($3::uuid IS NULL OR supplier_id=$3)
      AND ($4::uuid IS NULL OR EXISTS(SELECT 1 FROM market.order_items i WHERE i.order_id=o.id AND i.category_id=$4))
      AND ($5::timestamptz IS NULL OR created_at>=$5) AND ($6::timestamptz IS NULL OR created_at<=$6)
      AND ($7::boolean IS NULL OR archived=$7)
      AND ($8::uuid IS NULL OR buyer_id=$8 OR supplier_id=$8) ORDER BY created_at DESC,id`,
    [filters.status ?? null, filters.buyer_id ?? null, filters.supplier_id ?? null, filters.category_id ?? null,
      filters.date_from ?? null, filters.date_to ?? null, filters.archived ?? null, company?.id ?? null], ctx.query);
    // Never infer supplier rights from a requested supplier_id filter.
    for (let i = 0; i < results.items.length; i++) {
      const row = results.items[i];
      const side = await partyAccess(ctx, row.buyer_id, row.supplier_id);
      if (side === "buyer" || company?.kind === "buyer") results.items[i] = hideFinancials(row);
    }
    return results;
  }),
  route("GET", "/orders/:orderId", "buyer/supplier-member/admin", "Order timeline and readiness", async ctx => {
    const { order, side } = await scopedOrder(ctx, param(ctx, "orderId"));
    const timeline = (await ctx.db.query("SELECT * FROM market.order_status_events WHERE order_id=$1 ORDER BY created_at,id", [order.id])).rows;
    const shipments = (await ctx.db.query("SELECT * FROM market.shipments WHERE order_id=$1", [order.id])).rows;
    const documents = (await ctx.db.query("SELECT id,type,state,version,filename FROM market.documents WHERE checkout_id=$1 ORDER BY type,version", [order.checkout_id])).rows;
    const complete = ["purchase_order", "invoice"].every(type => documents.some(doc => doc.type === type && doc.state === "generated"));
    const result = { ...order, timeline, shipments, readiness: {
      payment_cleared: ["gateway", "bank_transfer", "no_payment_required"].includes(order.funding),
      credit_confirmed: order.funding === "credit", stock_confirmed: order.state !== "cancelled",
      documents_generated: complete, document_state: complete ? "generated" : "pending",
    }, documents };
    return side === "buyer" ? hideFinancials(result) : result;
  }),
  route("POST", "/orders/:orderId/transitions", "supplier-owner/admin", "Advance validated fulfilment stage", async ctx => {
    const { order, side } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    requireValue(side !== "buyer", 403, "SUPPLIER_REQUIRED", "Supplier/admin access is required.");
    if (side === "supplier") await supplierCompany(ctx.db, ctx.actor, order.supplier_id, true);
    const body = await ctx.body(z.object({ state: z.enum(["packed", "shipped", "delivered"]), reason: z.string().trim().min(1).max(1000) }).strict());
    if (order.state === body.state) return { id: order.id, state: order.state, replayed: true };
    const next: Record<string, string> = { order: "packed", packed: "shipped", shipped: "delivered" };
    requireValue(next[order.state] === body.state, 409, "INVALID_TRANSITION", "Advance exactly one fulfilment stage.");
    if (body.state === "shipped") {
      const shipment = await ctx.db.query("SELECT id FROM market.shipments WHERE order_id=$1", [order.id]);
      requireValue(shipment.rows.length, 409, "SHIPMENT_REQUIRED", "Add shipment tracking before marking shipped.");
    }
    await ctx.db.query("UPDATE market.orders SET state=$2 WHERE id=$1", [order.id, body.state]);
    await ctx.db.query("INSERT INTO market.order_status_events(order_id,actor_id,state,reason) VALUES($1,$2,$3,$4)", [order.id, ctx.actor!.id, body.state, body.reason]);
    await event(ctx.db, `order.${body.state}`, order.id, { order_id: order.id });
    if (body.state === "packed") await event(ctx.db, "packing_list.requested", order.id, { order_id: order.id });
    return { id: order.id, state: body.state };
  }),
  route("POST", "/orders/:orderId/shipments", "supplier-owner/admin", "Create tracking before shipping", async ctx => {
    const { order, side } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    requireValue(side !== "buyer", 403, "SUPPLIER_REQUIRED", "Supplier/admin access is required.");
    if (side === "supplier") await supplierCompany(ctx.db, ctx.actor, order.supplier_id, true);
    requireValue(order.state === "packed", 409, "SHIPMENT_STATE", "Pack the order before creating a shipment.");
    const body = await ctx.body(z.object({ carrier: z.string().trim().min(1).max(150), tracking_reference: z.string().trim().min(1).max(200) }).strict());
    return one(ctx.db, "INSERT INTO market.shipments(order_id,carrier,tracking_reference) VALUES($1,$2,$3) RETURNING *", [order.id, body.carrier, body.tracking_reference]);
  }),
  route("PATCH", "/orders/:orderId/shipments/:shipmentId", "supplier-owner/admin", "Correct tracking before shipment", async ctx => {
    const { order, side } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    requireValue(side !== "buyer", 403, "SUPPLIER_REQUIRED", "Supplier/admin access is required.");
    if (side === "supplier") await supplierCompany(ctx.db, ctx.actor, order.supplier_id, true);
    requireValue(order.state === "packed", 409, "SHIPMENT_STATE", "Tracking becomes historical after shipping.");
    const body = await ctx.body(z.object({ carrier: z.string().trim().min(1).max(150), tracking_reference: z.string().trim().min(1).max(200) }).strict());
    return one(ctx.db, "UPDATE market.shipments SET carrier=$3,tracking_reference=$4 WHERE order_id=$1 AND id=$2 RETURNING *", [order.id, param(ctx, "shipmentId"), body.carrier, body.tracking_reference]);
  }),
  route("POST", "/orders/:orderId/cancel", "buyer-approver/admin", "Cancel before packing; retain funding/refund history", async ctx => {
    const { order, side } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    requireValue(side === "buyer" || side === "admin", 403, "BUYER_REQUIRED", "Buyer/admin cancellation only.");
    if (side === "buyer") await buyerAccess(ctx, order.buyer_id, true);
    if (order.state === "cancelled") return { id: order.id, state: "cancelled", refund_state: order.refund_state, replayed: true };
    requireValue(order.state === "order", 409, "CANCELLATION_STAGE", "Packed/shipped orders require a dispute.");
    const body = await ctx.body(z.object({ reason: z.string().trim().min(3).max(1000) }).strict());
    const refund = ["gateway", "bank_transfer"].includes(order.funding) ? "manual_required" : "none";
    await ctx.db.query("SELECT market_private.restore_order_stock($1)", [order.id]);
    await ctx.db.query("UPDATE market.orders SET state='cancelled',refund_state=$2 WHERE id=$1", [order.id, refund]);
    await ctx.db.query("UPDATE market.commission_entries SET state='void' WHERE order_id=$1", [order.id]);
    // Cancellation is tenant-authorised; only admin/worker may inspect settlement rows.
    await ctx.db.query("SELECT market_private.void_settlement($1)", [order.id]);
    if (refund === "manual_required") await ctx.db.query("SELECT market_private.reconcile_payment($1,$2)",
      [order.checkout_id, "Cancelled funded order: manual refund required"]);
    await ctx.db.query("INSERT INTO market.order_status_events(order_id,actor_id,state,reason) VALUES($1,$2,'cancelled',$3)", [order.id, ctx.actor!.id, body.reason]);
    await event(ctx.db, "order.cancelled", order.id, { order_id: order.id, refund_state: refund });
    return { id: order.id, state: "cancelled", refund_state: refund };
  }),
  route("POST", "/orders/:orderId/archive", "buyer/supplier-member/admin", "Retain completed order for audit and repeat ordering", async ctx => {
    const { order } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    requireValue(["delivered", "settled", "cancelled"].includes(order.state), 409, "ARCHIVE_STATE", "Only completed orders may be archived.");
    await ctx.db.query("UPDATE market.orders SET archived=true WHERE id=$1", [order.id]);
    return { id: order.id, archived: true };
  }),
  route("POST", "/orders/:orderId/reorder/preview", "buyer-member", "Compare original order with current price/availability", async ctx => reorderPreview(ctx, param(ctx, "orderId"))),
  route("POST", "/orders/:orderId/reorder", "buyer-member", "Reorder selected unchanged preview lines into a fresh cart draft", async ctx => {
    const preview = await reorderPreview(ctx, param(ctx, "orderId"));
    const body = await ctx.body(z.object({ preview_hash: z.string().regex(/^[a-f0-9]{64}$/), items: linesInput }).strict());
    requireValue(body.preview_hash === preview.preview_hash, 409, "REORDER_CHANGED", "Prices or availability changed; review the current preview.");
    for (const line of body.items) requireValue(preview.items.some(item => item.valid && item.product_id === line.product_id &&
      units(item.quantity) === units(line.quantity) && configurationKey(item.configuration) === configurationKey(line.configuration)),
    422, "INVALID_REORDER_LINE", "Select only available original lines from the reviewed preview.");
    const own = await cart(ctx, preview.buyer_id);
    const items = [];
    for (const line of body.items) items.push(await addCartLine(ctx, own.id, line));
    return { cart_id: own.id, items, current_pricing: true };
  }),
  route("GET", "/buyer/dashboard", "buyer-member", "Verification, order/RFQ state and saved lists", async ctx => {
    const buyerId = companyId(ctx);
    const company = await buyerAccess(ctx, buyerId);
    const orders = (await ctx.db.query("SELECT id,state,funding,created_at FROM market.orders WHERE buyer_id=$1 ORDER BY created_at DESC,id LIMIT 10", [buyerId])).rows;
    const rfqs = (await ctx.db.query("SELECT id,state,current_version,deadline FROM market.rfqs WHERE buyer_id=$1 AND state NOT IN ('closed','accepted') ORDER BY created_at DESC,id LIMIT 10", [buyerId])).rows;
    const lists = (await ctx.db.query("SELECT id,name FROM market.saved_lists WHERE buyer_id=$1 ORDER BY created_at,id LIMIT 10", [buyerId])).rows;
    const checkouts = (await ctx.db.query("SELECT id,state,funding,expires_at FROM market.checkouts WHERE buyer_id=$1 AND state IN ('pending','reconciliation') ORDER BY created_at DESC,id LIMIT 10", [buyerId])).rows;
    const documents = (await ctx.db.query(`SELECT d.id,d.order_id,d.type,d.state,d.filename FROM market.documents d JOIN market.checkouts c ON c.id=d.checkout_id
      WHERE c.buyer_id=$1 ORDER BY d.created_at DESC,d.id LIMIT 20`, [buyerId])).rows;
    return { company_id: buyerId, account_status: company.status, verification_status: company.verification_status,
      recent_orders: orders, open_rfqs: rfqs, saved_lists: lists, pending_checkouts: checkouts,
      documents: { items: documents } };
  }),
];

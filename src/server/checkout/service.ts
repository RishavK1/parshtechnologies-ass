import type { Context } from "../http/router.ts";
import type { Snapshot } from "../commerce/prices.ts";
import { event, now } from "../commerce/shared.ts";
import { requireValue } from "../shared/errors.ts";
import { one } from "../shared/queries.ts";
import { productConfiguration } from "../commerce/prices.ts";
import { configurationKey } from "../catalogue/configuration.ts";

export type CheckoutRow = {
  id: string; buyer_id: string; supplier_id: string; initiated_by: string;
  state: string; funding: string; expires_at: Date | string; snapshot: Snapshot;
  address_snapshot: Record<string, unknown>; transfer_reference?: string | null;
  order_reference: string;
};
export async function checkout(ctx: Context, checkoutId: string, lock = true): Promise<CheckoutRow> {
  return one(ctx.db, `SELECT * FROM market.checkouts WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [checkoutId]);
}
export async function releaseCheckout(ctx: Context, row: CheckoutRow, state: "expired" | "cancelled"): Promise<CheckoutRow> {
  if (row.state !== "pending") return row;
  await ctx.db.query("SELECT market_private.finish_stock($1,false,$2)", [row.id, now(ctx)]);
  await ctx.db.query("UPDATE market.checkouts SET state=$2 WHERE id=$1", [row.id, state]);
  return { ...row, state };
}
export async function checkExpiry(ctx: Context, row: CheckoutRow): Promise<CheckoutRow> {
  if (row.state === "pending" && new Date(row.expires_at).getTime() <= now(ctx).getTime()) return releaseCheckout(ctx, row, "expired");
  return row;
}

export async function validateAcceptedItems(ctx: Context, snapshot: Snapshot) {
  // Accepted prices are binding; availability/configuration still needs validation.
  for (const item of snapshot.items) {
    const current = await productConfiguration(ctx, item);
    requireValue(current.inventory_mode === item.inventory_mode && current.unit === item.unit &&
      (current.inventory_mode !== "configuration" || configurationKey(item.configuration) === item.stock_key),
    409, "PRODUCT_CHANGED", "Product stock configuration changed. Request a new quotation.");
  }
}

export async function finaliseOrder(ctx: Context, row: CheckoutRow, funding: string) {
  const existing = (await ctx.db.query("SELECT id FROM market.orders WHERE checkout_id=$1", [row.id])).rows[0];
  if (existing) return { checkout_id: row.id, state: "confirmed", order_id: existing.id };
  const ready = await one(ctx.db, "SELECT market_private.locked_business_ready($1,$2) AS ready", [row.buyer_id, row.supplier_id]);
  const live = row.state === "pending" && new Date(row.expires_at).getTime() > now(ctx).getTime() && ready.ready;
  const stock = live && (await one(ctx.db, "SELECT market_private.finish_stock($1,true,$2) AS consumed", [row.id, now(ctx)])).consumed;
  if (!stock) {
    await ctx.db.query("SELECT market_private.finish_stock($1,false,$2)", [row.id, now(ctx)]);
    await ctx.db.query("UPDATE market.checkouts SET state='reconciliation',funding=$2 WHERE id=$1", [row.id, funding]);
    await ctx.db.query("SELECT market_private.reconcile_payment($1,$2)", [row.id, "Confirmed funding without an eligible live stock hold"]);
    await event(ctx.db, "payment.reconciliation_required", row.id, { checkout_id: row.id });
    return { checkout_id: row.id, state: "reconciliation", order_id: null };
  }
  const snapshot = row.snapshot as Snapshot;
  const order = await one(ctx.db, `INSERT INTO market.orders(checkout_id,buyer_id,supplier_id,snapshot,address_snapshot,funding,id)
    VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [row.id, row.buyer_id, row.supplier_id, JSON.stringify(snapshot), JSON.stringify(row.address_snapshot), funding, row.order_reference]);
  for (const item of snapshot.items) await ctx.db.query(`INSERT INTO market.order_items(order_id,product_id,category_id,quantity,snapshot)
    VALUES($1,$2,$3,$4,$5)`, [order.id, item.product_id, item.category_id, item.quantity, JSON.stringify(item)]);
  await ctx.db.query("UPDATE market.checkouts SET state='confirmed',funding=$2 WHERE id=$1", [row.id, funding]);
  await ctx.db.query("INSERT INTO market.commission_entries(order_id,amount) VALUES($1,$2)", [order.id, snapshot.commission]);
  await ctx.db.query("INSERT INTO market.supplier_settlements(order_id,supplier_id,amount) VALUES($1,$2,$3)", [order.id, row.supplier_id, snapshot.supplier_payable]);
  await ctx.db.query("INSERT INTO market.order_status_events(order_id,actor_id,state,reason) VALUES($1,$2,'order','Funding confirmed')", [order.id, ctx.actor?.id ?? null]);
  await event(ctx.db, "order.confirmed", order.id, { order_id: order.id, buyer_id: row.buyer_id, supplier_id: row.supplier_id });
  await event(ctx.db, "documents.requested", order.id, { order_id: order.id,
    types: ["purchase_order", "invoice", ...(["gateway", "bank_transfer"].includes(funding) ? ["receipt"] : [])] });
  return { checkout_id: row.id, state: "confirmed", order_id: order.id };
}

import { z } from "zod";
import { adminOnly, supplierCompany } from "../auth.ts";
import type { Context, Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { dateTime, id } from "../shared/validation.ts";
import { exportCsv } from "../imports/csv.ts";
import { one } from "../shared/queries.ts";

function filters(ctx: Context) {
  const result = parse(z.object({ date_from: dateTime.optional(), date_to: dateTime.optional(), supplier_id: id.optional() }), ctx.query);
  requireValue(!result.date_from || !result.date_to || Date.parse(result.date_from) <= Date.parse(result.date_to), 422, "DATE_RANGE", "Start must precede end.");
  return result;
}
async function scope(ctx: Context, supplier: boolean) {
  if (!supplier) { adminOnly(ctx.actor); return filters(ctx); }
  const result = filters(ctx);
  const supplierId = parse(id, ctx.query.company_id);
  await supplierCompany(ctx.db, ctx.actor, supplierId);
  requireValue(!result.supplier_id || result.supplier_id === supplierId, 403, "SUPPLIER_SCOPE", "Reports may only use your own supplier.");
  return { ...result, supplier_id: supplierId };
}
const condition = `($1::timestamptz IS NULL OR o.created_at>=$1) AND ($2::timestamptz IS NULL OR o.created_at<=$2)
 AND ($3::uuid IS NULL OR o.supplier_id=$3)`;

async function overview(ctx: Context, supplier: boolean) {
  const input = await scope(ctx, supplier);
  const args = [input.date_from ?? null, input.date_to ?? null, input.supplier_id ?? null];
   const totals = await one(ctx.db, `SELECT count(*) FILTER(WHERE o.state<>'cancelled')::integer AS confirmed_orders,
    COALESCE(sum((o.snapshot->>'subtotal')::numeric) FILTER(WHERE o.state<>'cancelled'),0)::text AS gmv,
    COALESCE(sum(c.amount) FILTER(WHERE c.state='recorded'),0)::text AS commission
    FROM market.orders o LEFT JOIN market.commission_entries c ON c.order_id=o.id WHERE ${condition}`, args);
  const fill = (await ctx.db.query(`SELECT i.snapshot->>'unit' AS unit,
    sum(i.quantity)::text AS confirmed_quantity,
    COALESCE(sum(i.quantity) FILTER(WHERE o.state IN ('delivered','settled')),0)::text AS fulfilled_quantity,
    round(100.0*COALESCE(sum(i.quantity) FILTER(WHERE o.state IN ('delivered','settled')),0)/NULLIF(sum(i.quantity),0),2)::text AS fill_rate_percent
    FROM market.orders o JOIN market.order_items i ON i.order_id=o.id
    WHERE ${condition} AND o.state<>'cancelled' GROUP BY i.snapshot->>'unit' ORDER BY unit`, args)).rows;
  return { currency: "INR", ...totals, fill_rate_by_unit: fill,
    definitions: { confirmed_orders: "Non-cancelled confirmed orders", date_scope: "Inclusive order creation timestamps (date_from/date_to)",
      gmv: "Non-cancelled merchandise subtotal; tax/delivery excluded; credit included", commission: "Recorded ledger entries; not evidence of funds received or paid",
      fill_rate: "Delivered/settled quantity divided by non-cancelled confirmed quantity, per unit" } };
}

async function exportOrders(ctx: Context) {
  const input = await scope(ctx, false);
  const result = await ctx.db.query(`SELECT o.id AS order_id,o.buyer_id,o.supplier_id,o.state,o.funding,o.created_at,
    o.snapshot->>'currency' AS currency,o.snapshot->>'subtotal' AS merchandise_subtotal,o.snapshot->>'tax' AS tax,
    o.snapshot->>'delivery_fee' AS delivery_fee,o.snapshot->>'delivery_tax' AS delivery_tax,o.snapshot->>'total' AS total,
    c.amount::text AS commission,c.state AS commission_state,s.amount::text AS supplier_payable,s.state AS settlement_state,
    o.refund_state FROM market.orders o LEFT JOIN market.commission_entries c ON c.order_id=o.id
    LEFT JOIN market.supplier_settlements s ON s.order_id=o.id WHERE ${condition} ORDER BY o.created_at,o.id LIMIT 1001`,
  [input.date_from ?? null, input.date_to ?? null, input.supplier_id ?? null]);
  requireValue(result.rows.length <= 1000, 422, "EXPORT_LIMIT", "Narrow filters to at most 1,000 orders.");
  return csvResponse(exportCsv(result.rows.map(row => ({ ...row, created_at: new Date(row.created_at).toISOString() })),
    ["order_id","buyer_id","supplier_id","state","funding","created_at","currency","merchandise_subtotal","tax","delivery_fee","delivery_tax","total","commission","commission_state","supplier_payable","settlement_state","refund_state"]), "orders.csv");
}
function csvResponse(text: string, filename: string) {
  return new Response(text, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${filename}"` } });
}
async function settlementExport(ctx: Context, supplier: boolean) {
  const input = await scope(ctx, supplier);
  const rows = await ctx.db.query(`SELECT s.id,s.order_id,s.supplier_id,s.amount::text,s.state,s.evidence,o.snapshot->>'currency' AS currency
    FROM market.supplier_settlements s JOIN market.orders o ON o.id=s.order_id WHERE ${condition} ORDER BY s.id LIMIT 1001`,
  [input.date_from ?? null, input.date_to ?? null, input.supplier_id ?? null]);
  requireValue(rows.rows.length <= 1000, 422, "EXPORT_LIMIT", "Narrow filters to at most 1,000 settlements.");
  return csvResponse(exportCsv(rows.rows, ["id","order_id","supplier_id","currency","amount","state","evidence"]), "settlements.csv");
}

export const reportRoutes: Route[] = [
  route("GET", "/admin/reports/overview", "admin", "GMV, commission and unit-aware fill rate", ctx => overview(ctx, false)),
  route("GET", "/supplier/reports/overview", "supplier-owner", "Supplier-scoped commercial metrics", ctx => overview(ctx, true)),
  route("GET", "/admin/reports/categories", "admin", "Category throughput without mixing units", async ctx => {
    const input = await scope(ctx, false);
    return (await ctx.db.query(`SELECT i.category_id,c.name,i.snapshot->>'unit' AS unit,
      count(DISTINCT o.id)::integer AS orders,sum(i.quantity)::text AS quantity,
      sum((i.snapshot->>'subtotal')::numeric)::text AS merchandise_value
      FROM market.orders o JOIN market.order_items i ON i.order_id=o.id JOIN market.categories c ON c.id=i.category_id
      WHERE ${condition} AND o.state<>'cancelled' GROUP BY i.category_id,c.name,i.snapshot->>'unit' ORDER BY c.name,unit`,
    [input.date_from ?? null, input.date_to ?? null, input.supplier_id ?? null])).rows;
  }),
  route("GET", "/admin/exports/orders", "admin", "Bounded accounting-ready order CSV", exportOrders),
  route("GET", "/admin/exports/settlements", "admin", "Bounded platform settlement CSV", ctx => settlementExport(ctx, false)),
  route("GET", "/supplier/exports/settlements", "supplier-owner", "Own supplier settlement CSV", ctx => settlementExport(ctx, true)),
  route("GET", "/admin/dashboard", "admin", "Operational readiness, queues and failures", async ctx => {
    adminOnly(ctx.actor);
    const counts = await one(ctx.db, `SELECT
      (SELECT count(*)::integer FROM market.verifications WHERE state='pending') AS pending_verifications,
      (SELECT count(*)::integer FROM market.orders WHERE state IN ('order','packed','shipped')) AS active_orders,
      (SELECT count(*)::integer FROM market.background_jobs WHERE state='failed') AS failed_jobs,
      (SELECT count(*)::integer FROM market.documents WHERE state IN ('pending','failed')) AS pending_documents,
      (SELECT count(*)::integer FROM market.event_failures WHERE attempts>=3) AS failed_events,
      (SELECT count(*)::integer FROM market.payment_reconciliations WHERE state='open') AS payment_reconciliations`);
    return { ...counts, email_delivery: ctx.config.smtp ? "smtp_acceptance_tracked" : "recorded_only", metrics: await overview(ctx, false) };
  }),
  route("GET", "/supplier/dashboard", "supplier-owner", "Own RFQ, order and document readiness", async ctx => {
    const input = await scope(ctx, true);
    const company = await supplierCompany(ctx.db, ctx.actor, input.supplier_id!);
    const orders = (await ctx.db.query(`SELECT o.id,o.state,o.created_at,
      EXISTS(SELECT 1 FROM market.documents d WHERE d.order_id=o.id AND d.type='purchase_order' AND d.state='generated') AS po_ready,
      EXISTS(SELECT 1 FROM market.documents d WHERE d.order_id=o.id AND d.type='invoice' AND d.state='generated') AS invoice_ready
      FROM market.orders o WHERE supplier_id=$1 ORDER BY created_at DESC,id LIMIT 20`, [input.supplier_id])).rows;
    const rfqs = (await ctx.db.query("SELECT id,state,current_version FROM market.rfqs WHERE supplier_id=$1 AND state NOT IN ('draft','closed','accepted') ORDER BY created_at DESC,id LIMIT 20", [input.supplier_id])).rows;
    return { verification_status: company.verification_status, orders, rfqs, metrics: await overview(ctx, true) };
  }),
];

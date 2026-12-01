import { z } from "zod";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { adminOnly, companyAccess, signedIn } from "../auth.ts";
import { command, event, scopedOrder } from "../commerce/shared.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { id } from "../shared/validation.ts";

export const disputeRoutes: Route[] = [
  route("GET", "/admin/disputes", "admin", "Paginated platform dispute queue", async ctx => {
    adminOnly(ctx.actor);
    const input = parse(z.object({ state: z.enum(["open", "resolved"]).optional(), order_id: id.optional(), company_id: id.optional() }), ctx.query);
    return paginate(ctx.db, `SELECT d.id,d.order_id,d.opened_by,d.reason,d.state,d.resolution,d.resolved_by,d.created_at,
      o.buyer_id,o.supplier_id FROM market.disputes d JOIN market.orders o ON o.id=d.order_id
      WHERE ($1::text IS NULL OR d.state=$1) AND ($2::uuid IS NULL OR d.order_id=$2)
      AND ($3::uuid IS NULL OR o.buyer_id=$3 OR o.supplier_id=$3) ORDER BY d.created_at DESC,d.id`,
    [input.state ?? null, input.order_id ?? null, input.company_id ?? null], ctx.query);
  }),
  route("GET", "/orders/:orderId/disputes", "buyer/supplier-member/admin", "Order dispute history", async ctx => {
    const { order } = await scopedOrder(ctx, param(ctx, "orderId"));
    return paginate(ctx.db, "SELECT * FROM market.disputes WHERE order_id=$1 ORDER BY created_at,id", [order.id], ctx.query);
  }),
  route("POST", "/orders/:orderId/disputes", "buyer/supplier-member", "Open an order dispute", async ctx => {
    const { order } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    const body = await ctx.body(z.object({ reason: z.string().trim().min(3).max(3000) }).strict());
    return command(ctx, `dispute:${order.id}`, body, async () => {
      const result = await one(ctx.db, "INSERT INTO market.disputes(order_id,opened_by,reason) VALUES($1,$2,$3) RETURNING *", [order.id, ctx.actor!.id, body.reason]);
      await event(ctx.db, "dispute.opened", result.id, { order_id: order.id });
      return result;
    });
  }),
  route("GET", "/disputes/:disputeId", "buyer/supplier-member/admin", "Dispute and participant messages", async ctx => {
    signedIn(ctx.actor);
    const dispute = await one(ctx.db, "SELECT * FROM market.disputes WHERE id=$1", [param(ctx, "disputeId")]);
    await scopedOrder(ctx, dispute.order_id);
    return { ...dispute, messages: (await ctx.db.query("SELECT * FROM market.dispute_messages WHERE dispute_id=$1 ORDER BY created_at,id LIMIT 100", [dispute.id])).rows };
  }),
  route("POST", "/disputes/:disputeId/messages", "buyer/supplier-member/admin", "Add dispute discussion", async ctx => {
    signedIn(ctx.actor);
    const dispute = await one(ctx.db, "SELECT * FROM market.disputes WHERE id=$1 FOR UPDATE", [param(ctx, "disputeId")]);
    await scopedOrder(ctx, dispute.order_id);
    requireValue(dispute.state === "open", 409, "DISPUTE_CLOSED", "This dispute has been resolved.");
    const body = await ctx.body(z.object({ message: z.string().trim().min(1).max(5000) }).strict());
    return one(ctx.db, "INSERT INTO market.dispute_messages(dispute_id,actor_id,message) VALUES($1,$2,$3) RETURNING *", [dispute.id, ctx.actor!.id, body.message]);
  }),
  route("POST", "/admin/disputes/:disputeId/resolve", "admin", "Resolve dispute with an auditable decision", async ctx => {
    const actor = adminOnly(ctx.actor);
    const disputeId = param(ctx, "disputeId");
    const initial = await one(ctx.db, "SELECT order_id FROM market.disputes WHERE id=$1", [disputeId]);
    await scopedOrder(ctx, initial.order_id, true);
    const dispute = await one(ctx.db, "SELECT * FROM market.disputes WHERE id=$1 FOR UPDATE", [disputeId]);
    requireValue(dispute.state === "open", 409, "ALREADY_RESOLVED", "This dispute was already resolved.");
    const body = await ctx.body(z.object({ resolution: z.string().trim().min(3).max(3000) }).strict());
    const result = await one(ctx.db, "UPDATE market.disputes SET state='resolved',resolution=$2,resolved_by=$3 WHERE id=$1 RETURNING *", [disputeId, body.resolution, actor.id]);
    await event(ctx.db, "dispute.resolved", disputeId, { order_id: dispute.order_id, resolved_by: actor.id });
    return result;
  }),
  route("GET", "/supplier/settlements", "supplier-member", "Own supplier payable and demo settlement records", async ctx => {
    const actor = signedIn(ctx.actor);
    const suppliers = await ctx.db.query(`SELECT 1 FROM market.memberships m JOIN market.companies c ON c.id=m.company_id
      WHERE m.user_id=$1 AND c.kind='supplier' AND c.status='active' LIMIT 1`, [actor.id]);
    requireValue(suppliers.rows.length > 0, 403, "SUPPLIER_REQUIRED", "Supplier membership is required.");
    const companyId = ctx.query.company_id === undefined ? null : parse(id, ctx.query.company_id);
    if (companyId) {
      const company = await companyAccess(ctx.db, actor, companyId);
      requireValue(company.kind === "supplier" && company.member_role, 403, "SUPPLIER_REQUIRED", "Select your supplier business.");
    }
    return paginate(ctx.db, "SELECT * FROM market.supplier_settlements WHERE ($1::uuid IS NULL OR supplier_id=$1) ORDER BY id", [companyId], ctx.query);
  }),
  route("GET", "/admin/settlements", "admin", "Platform settlement ledger", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT * FROM market.supplier_settlements ORDER BY id", [], ctx.query);
  }),
  route("POST", "/admin/settlements/:settlementId/confirm-demo", "admin", "Record demo settlement after delivery and dispute checks", async ctx => {
    const actor = adminOnly(ctx.actor);
    const settlementId = param(ctx, "settlementId");
    const initial = await one(ctx.db, "SELECT order_id FROM market.supplier_settlements WHERE id=$1", [settlementId]);
    const { order } = await scopedOrder(ctx, initial.order_id, true);
    const settlement = await one(ctx.db, "SELECT * FROM market.supplier_settlements WHERE id=$1 FOR UPDATE", [settlementId]);
    if (settlement.state === "settled_demo") return { id: settlementId, state: "settled_demo", replayed: true };
    requireValue(order.state === "delivered" && settlement.state === "pending", 409, "SETTLEMENT_STATE", "Delivery and a pending payable are required.");
    const disputes = await ctx.db.query("SELECT id FROM market.disputes WHERE order_id=$1 AND state='open'", [order.id]);
    const reconciliations = await ctx.db.query("SELECT id FROM market.payment_reconciliations WHERE checkout_id=$1 AND state='open'", [order.checkout_id]);
    requireValue(disputes.rows.length === 0 && reconciliations.rows.length === 0, 409, "SETTLEMENT_HOLD", "Resolve open disputes and payment discrepancies first.");
    const body = await ctx.body(z.object({ evidence: z.string().trim().min(3).max(2000) }).strict());
    await ctx.db.query("UPDATE market.supplier_settlements SET state='settled_demo',evidence=$2,confirmed_by=$3 WHERE id=$1", [settlementId, body.evidence, actor.id]);
    await ctx.db.query("UPDATE market.orders SET state='settled' WHERE id=$1", [order.id]);
    await ctx.db.query("INSERT INTO market.order_status_events(order_id,actor_id,state,reason) VALUES($1,$2,'settled',$3)", [order.id, actor.id, body.evidence]);
    await event(ctx.db, "settlement.demo_confirmed", settlementId, { order_id: order.id, confirmed_by: actor.id });
    return { id: settlementId, state: "settled_demo", real_transfer: false };
  }),
];

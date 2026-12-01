import { createHash } from "node:crypto";
import { z } from "zod";
import type { Context } from "../http/router.ts";
import type { Db } from "../database.ts";
import { companyAccess, signedIn } from "../auth.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one } from "../shared/queries.ts";
import { id } from "../shared/validation.ts";

export function now(ctx: Context): Date { return ctx.config.clock?.() ?? new Date(); }
export function companyId(ctx: Context): string { return parse(id, ctx.query.company_id); }

export async function buyerAccess(ctx: Context, buyerId: string, purchase = false) {
  const actor = signedIn(ctx.actor);
  const company = await companyAccess(ctx.db, actor, buyerId);
  requireValue(company.kind === "buyer", 403, "BUYER_REQUIRED", "Use a buyer business.");
  // The buyer ID came from the request or an authorised saved/cart/trade record.
  // RLS still requires live buyer membership; this is transaction-local only.
  await ctx.db.query("SELECT set_config('request.buyer_company_id', $1, true)", [buyerId]);
  if (purchase) {
    requireValue(company.verification_status === "approved", 403, "VERIFICATION_REQUIRED", "Buyer verification is required.");
    const approver = await ctx.db.query(`SELECT 1 FROM market.approvers a JOIN market.memberships m ON m.id=a.member_id
      WHERE a.company_id=$1 AND m.user_id=$2`, [buyerId, actor.id]);
    requireValue(company.member_role === "owner" || approver.rows.length > 0, 403, "APPROVER_REQUIRED", "An owner or designated approver must approve this purchase.");
  }
  return company;
}

export async function verifiedBuyer(ctx: Context, buyerId: string) {
  const company = await buyerAccess(ctx, buyerId);
  requireValue(company.verification_status === "approved", 403, "VERIFICATION_REQUIRED", "Buyer verification is required.");
  return company;
}

export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${JSON.stringify(key)}:${canonical(value)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export function hash(value: unknown): string { return createHash("sha256").update(canonical(value)).digest("hex"); }

export async function command<T>(ctx: Context, operation: string, body: unknown, work: () => Promise<T>): Promise<T> {
  const actor = signedIn(ctx.actor);
  const key = parse(z.string().regex(/^[A-Za-z0-9_-]{8,100}$/), ctx.request.headers.get("idempotency-key"));
  await ctx.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,23))", [`${actor.id}:${operation}:${key}`]);
  const previous = await ctx.db.query("SELECT * FROM market.command_keys WHERE actor_id=$1 AND operation=$2 AND key=$3", [actor.id, operation, key]);
  const bodyHash = hash(body);
  if (previous.rows[0]) {
    requireValue(previous.rows[0].body_hash === bodyHash, 409, "IDEMPOTENCY_CONFLICT", "This key was used with different inputs.");
    return previous.rows[0].result as T;
  }
  const result = await work();
  await ctx.db.query("INSERT INTO market.command_keys(actor_id,operation,key,body_hash,result) VALUES($1,$2,$3,$4,$5)",
    [actor.id, operation, key, bodyHash, JSON.stringify(result)]);
  return result;
}

export async function event(db: Db, kind: string, entityId: string, payload: Record<string, unknown>, suffix = "") {
  await db.query("SELECT market_private.emit_event($1,$2,$3,$4)",
  [`${kind}:${entityId}:${suffix}`, kind, entityId, JSON.stringify(payload)]);
}

export async function partyAccess(ctx: Context, buyerId: string, supplierId: string) {
  signedIn(ctx.actor);
  if (ctx.actor!.isAdmin) return "admin" as const;
  const membership = await ctx.db.query("SELECT company_id FROM market.memberships WHERE user_id=$1 AND company_id=ANY($2::uuid[])", [ctx.actor!.id, [buyerId, supplierId]]);
  requireValue(membership.rows.length, 404, "NOT_FOUND", "Record not found.");
  const side = membership.rows.some(row => row.company_id === supplierId) ? "supplier" : "buyer";
  await companyAccess(ctx.db, ctx.actor, side === "supplier" ? supplierId : buyerId);
  return side;
}

export async function scopedOrder(ctx: Context, orderId: string, lock = false) {
  signedIn(ctx.actor);
  const order = await one(ctx.db, `SELECT * FROM market.orders WHERE id=$1${lock ? " FOR UPDATE" : ""}`, [orderId]);
  const side = await partyAccess(ctx, order.buyer_id, order.supplier_id);
  return { order, side };
}

export function hideFinancials<T>(value: T): T {
  if (Array.isArray(value)) return value.map(hideFinancials) as T;
  if (value && typeof value === "object" && !(value instanceof Date)) {
    return Object.fromEntries(Object.entries(value).filter(([key]) =>
      !["commission", "commission_bps", "supplier_merchandise_payable", "supplier_payable"].includes(key))
      .map(([key, nested]) => [key, hideFinancials(nested)])) as T;
  }
  return value;
}

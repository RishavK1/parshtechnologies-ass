import { timingSafeEqual } from "node:crypto";
import type { Config } from "./config.ts";
import type { Db } from "./database.ts";
import { ApiError, requireValue } from "./shared/errors.ts";
import { supabaseIdentity } from "./supabase/auth.ts";

export type Actor = { id: string; status: string; isAdmin: boolean };

export async function readIdentity(request: Request, config: Config): Promise<{ id: string; sessionId?: string } | null> {
  if (!request.headers.has("authorization")) return null;
  if (config.authMode === "supabase") return supabaseIdentity(request, config);
  const id = readLocalIdentity(request, config);
  return id ? { id } : null;
}

export function readLocalIdentity(request: Request, config: Config): string | null {
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;
  if (config.authMode !== "local") throw new ApiError(503, "AUTH_NOT_CONNECTED", "Real authentication is not connected yet.");
  const match = /^Bearer ([A-Za-z0-9_-]{32,200})$/.exec(authorization);
  if (!match) throw new ApiError(401, "INVALID_SESSION", "Use a valid bearer token.");
  const incoming = Buffer.from(match[1]);
  for (const [token, userId] of Object.entries(config.localTokens)) {
    const expected = Buffer.from(token);
    if (incoming.length === expected.length && timingSafeEqual(incoming, expected)) return userId;
  }
  throw new ApiError(401, "INVALID_SESSION", "The session is not valid.");
}

export async function readActor(db: Db, userId: string | null): Promise<Actor | null> {
  if (!userId) return null;
  const { rows } = await db.query("SELECT id, status, market_private.is_admin() AS is_admin FROM market.profiles WHERE id=$1", [userId]);
  requireValue(rows[0], 401, "INVALID_SESSION", "The user no longer exists.");
  requireValue(rows[0].status === "active", 403, "ACCOUNT_SUSPENDED", "This account is suspended.");
  return { id: userId, status: rows[0].status, isAdmin: rows[0].is_admin };
}

export function signedIn(actor: Actor | null): Actor {
  requireValue(actor, 401, "LOGIN_REQUIRED", "Sign in to continue.");
  return actor;
}

export function adminOnly(actor: Actor | null): Actor {
  const user = signedIn(actor);
  requireValue(user.isAdmin, 403, "ADMIN_REQUIRED", "Administrator access is required.");
  return user;
}

export async function companyAccess(db: Db, actor: Actor | null, companyId: string, ownerOnly = false) {
  const user = signedIn(actor);
  const { rows } = await db.query(`SELECT c.*, m.role AS member_role FROM market.companies c
    LEFT JOIN market.memberships m ON m.company_id=c.id AND m.user_id=$2
    WHERE c.id=$1`, [companyId, user.id]);
  const company = rows[0];
  requireValue(company && (user.isAdmin || company.member_role), 404, "NOT_FOUND", "Company not found.");
  requireValue(company.status === "active", 403, "COMPANY_SUSPENDED", "This company is suspended.");
  requireValue(!ownerOnly || user.isAdmin || company.member_role === "owner", 403, "OWNER_REQUIRED", "Company owner access is required.");
  return company;
}

export async function supplierCompany(db: Db, actor: Actor | null, companyId: string, approved = false) {
  const company = await companyAccess(db, actor, companyId, true);
  requireValue(company.kind === "supplier", 403, "SUPPLIER_REQUIRED", "Use a supplier company.");
  requireValue(!approved || company.verification_status === "approved", 403, "VERIFICATION_REQUIRED", "Supplier approval is required.");
  return company;
}

// Selecting a workspace never grants membership, even to an administrator.
// RLS independently checks the selected buyer's live membership and status.
export async function buyerCatalogueCompany(db: Db, actor: Actor | null, companyId: string) {
  const company = await companyAccess(db, actor, companyId);
  requireValue(company.member_role, 404, "NOT_FOUND", "Company not found.");
  requireValue(company.kind === "buyer", 422, "BUYER_REQUIRED", "Select a buyer company.");
  await db.query("SELECT set_config('request.buyer_company_id', $1, true)", [companyId]);
  return company;
}

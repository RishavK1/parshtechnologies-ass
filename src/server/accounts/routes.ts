import { z } from "zod";
import { adminOnly, companyAccess, signedIn } from "../auth.ts";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { audit } from "../shared/audit.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { id, name, patchSchema } from "../shared/validation.ts";

const companyInput = z.object({
  kind: z.enum(["buyer", "supplier"]), name,
  tax_id: z.string().trim().min(1).max(40).nullable().default(null),
  tax_display: z.enum(["inclusive", "exclusive"]).default("exclusive"),
}).strict();
const addressInput = z.object({
  label: name, line1: z.string().trim().min(1).max(300), city: name, region: name,
  postal_code: z.string().trim().regex(/^[A-Za-z0-9 -]{3,16}$/),
  country: z.string().regex(/^[A-Z]{2}$/).default("IN"),
}).strict();
const memberInput = z.object({ user_id: id, role: z.enum(["owner", "member"]) }).strict();

export const accountRoutes: Route[] = [
  route("GET", "/me", "signed-in", "Current profile and memberships", async ctx => {
    const actor = signedIn(ctx.actor);
    const profile = await one(ctx.db, "SELECT id,display_name,status,created_at FROM market.profiles WHERE id=$1", [actor.id]);
    const memberships = await ctx.db.query(`SELECT m.id,m.company_id,m.role,c.name,c.kind,c.verification_status,c.status AS company_status
      FROM market.memberships m JOIN market.companies c ON c.id=m.company_id WHERE m.user_id=$1 ORDER BY c.created_at,m.id`, [actor.id]);
    return { ...profile, is_admin: actor.isAdmin, memberships: memberships.rows };
  }),
  route("PATCH", "/me", "signed-in", "Update display name", async ctx => {
    const actor = signedIn(ctx.actor);
    const body = await ctx.body(z.object({ display_name: name }).strict());
    return one(ctx.db, "UPDATE market.profiles SET display_name=$2 WHERE id=$1 RETURNING id,display_name,status", [actor.id, body.display_name]);
  }),
  route("POST", "/companies", "signed-in", "Register a business", async ctx => {
    const actor = signedIn(ctx.actor);
    const body = await ctx.body(companyInput);
    const company = await one(ctx.db, `INSERT INTO market.companies(kind,name,tax_id,created_by,tax_display)
      VALUES($1,$2,$3,$4,$5) RETURNING *`, [body.kind, body.name, body.tax_id, actor.id, body.tax_display]);
    await ctx.db.query("INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,'owner')", [company.id, actor.id]);
    if (body.kind === "supplier") await ctx.db.query(
      "INSERT INTO market.supplier_profiles(company_id,public_name) VALUES($1,$2)", [company.id, body.name]);
    await audit(ctx.db, "company.created", company.id, { kind: body.kind });
    return company;
  }),
  route("GET", "/companies/:companyId", "company-member", "Read business", async ctx => companyAccess(ctx.db, ctx.actor, param(ctx, "companyId"))),
  route("PATCH", "/companies/:companyId", "company-owner", "Update business name/tax fields", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const body = await ctx.body(patchSchema(companyInput.omit({ kind: true })));
    const result = await one(ctx.db, `UPDATE market.companies SET name=COALESCE($2,name),
      tax_id=CASE WHEN $3 THEN $4 ELSE tax_id END,tax_display=COALESCE($5,tax_display) WHERE id=$1 RETURNING *`,
    [companyId, body.name ?? null, Object.hasOwn(body, "tax_id"), body.tax_id ?? null, body.tax_display ?? null]);
    await audit(ctx.db, "company.updated", companyId);
    return result;
  }),
  route("GET", "/companies/:companyId/members", "company-member", "List company members", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    return paginate(ctx.db, `SELECT m.id,m.user_id,m.role,p.display_name FROM market.memberships m
      JOIN market.profiles p ON p.id=m.user_id WHERE company_id=$1 ORDER BY m.id`, [companyId], ctx.query);
  }),
  route("POST", "/companies/:companyId/members", "company-owner", "Assign existing user membership", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const body = await ctx.body(memberInput);
    const result = await one(ctx.db, "INSERT INTO market.memberships(company_id,user_id,role) VALUES($1,$2,$3) RETURNING *", [companyId, body.user_id, body.role]);
    await audit(ctx.db, "member.added", result.id, { company_id: companyId });
    return result;
  }),
  route("PATCH", "/companies/:companyId/members/:memberId", "company-owner", "Change member role", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const body = await ctx.body(z.object({ role: z.enum(["owner", "member"]) }).strict());
    // Lock the parent before reading ownership; concurrent owner edits are serialised.
    await ctx.db.query("SELECT id FROM market.companies WHERE id=$1 FOR UPDATE", [companyId]);
    const member = await one(ctx.db, "SELECT * FROM market.memberships WHERE company_id=$1 AND id=$2", [companyId, param(ctx, "memberId")]);
    if (member.role === "owner" && body.role !== "owner") {
      const count = await one(ctx.db, "SELECT count(*)::integer AS count FROM market.memberships WHERE company_id=$1 AND role='owner'", [companyId]);
      requireValue(count.count > 1, 409, "LAST_OWNER", "Assign another owner first.");
    }
    await ctx.db.query("UPDATE market.memberships SET role=$2 WHERE id=$1", [member.id, body.role]);
    await audit(ctx.db, "member.role_changed", member.id, { role: body.role });
    return { ...member, role: body.role };
  }),
  route("DELETE", "/companies/:companyId/members/:memberId", "company-owner", "Remove member", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    await ctx.db.query("SELECT id FROM market.companies WHERE id=$1 FOR UPDATE", [companyId]);
    const member = await one(ctx.db, "SELECT * FROM market.memberships WHERE company_id=$1 AND id=$2", [companyId, param(ctx, "memberId")]);
    if (member.role === "owner") {
      const count = await one(ctx.db, "SELECT count(*)::integer AS count FROM market.memberships WHERE company_id=$1 AND role='owner'", [companyId]);
      requireValue(count.count > 1, 409, "LAST_OWNER", "Assign another owner first.");
    }
    await ctx.db.query("DELETE FROM market.memberships WHERE id=$1", [member.id]);
    await audit(ctx.db, "member.removed", member.id);
    return { removed: true };
  }),
  route("GET", "/companies/:companyId/approvers", "company-member", "List designated approvers", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    return paginate(ctx.db, "SELECT id,member_id FROM market.approvers WHERE company_id=$1 ORDER BY id", [companyId], ctx.query);
  }),
  route("POST", "/companies/:companyId/approvers", "company-owner", "Assign designated approver", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const body = await ctx.body(z.object({ member_id: id }).strict());
    const result = await one(ctx.db, "INSERT INTO market.approvers(company_id,member_id) VALUES($1,$2) RETURNING *", [companyId, body.member_id]);
    await audit(ctx.db, "approver.assigned", result.id);
    return result;
  }),
  route("DELETE", "/companies/:companyId/approvers/:assignmentId", "company-owner", "Remove approver assignment", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const result = await one(ctx.db, "DELETE FROM market.approvers WHERE company_id=$1 AND id=$2 RETURNING id", [companyId, param(ctx, "assignmentId")]);
    await audit(ctx.db, "approver.removed", result.id);
    return { removed: true };
  }),
  route("GET", "/companies/:companyId/addresses", "company-member", "List active delivery/billing addresses", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    return paginate(ctx.db, "SELECT * FROM market.addresses WHERE company_id=$1 AND NOT archived ORDER BY id", [companyId], ctx.query);
  }),
  route("POST", "/companies/:companyId/addresses", "company-owner", "Create address", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const body = await ctx.body(addressInput);
    return one(ctx.db, `INSERT INTO market.addresses(company_id,label,line1,city,region,postal_code,country)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [companyId, body.label, body.line1, body.city, body.region, body.postal_code, body.country]);
  }),
  route("GET", "/companies/:companyId/addresses/:addressId", "company-member", "Read address", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    return one(ctx.db, "SELECT * FROM market.addresses WHERE company_id=$1 AND id=$2 AND NOT archived", [companyId, param(ctx, "addressId")]);
  }),
  route("PATCH", "/companies/:companyId/addresses/:addressId", "company-owner", "Update address", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    const addressId = param(ctx, "addressId");
    const old = await one(ctx.db, "SELECT * FROM market.addresses WHERE company_id=$1 AND id=$2 AND NOT archived FOR UPDATE", [companyId, addressId]);
    const patch = await ctx.body(patchSchema(addressInput));
    const body = { ...old, ...patch };
    return one(ctx.db, `UPDATE market.addresses SET label=$2,line1=$3,city=$4,region=$5,postal_code=$6,country=$7
      WHERE id=$1 RETURNING *`, [addressId, body.label, body.line1, body.city, body.region, body.postal_code, body.country]);
  }),
  route("DELETE", "/companies/:companyId/addresses/:addressId", "company-owner", "Archive address", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId, true);
    await one(ctx.db, "UPDATE market.addresses SET archived=true WHERE company_id=$1 AND id=$2 AND NOT archived RETURNING id", [companyId, param(ctx, "addressId")]);
    return { archived: true };
  }),
  route("GET", "/companies/:companyId/verifications", "company-member", "Verification history", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    return paginate(ctx.db, "SELECT * FROM market.verifications WHERE company_id=$1 ORDER BY submitted_at DESC,id", [companyId], ctx.query);
  }),
  route("POST", "/companies/:companyId/verifications", "company-owner", "Submit business documents for review", async ctx => {
    const actor = signedIn(ctx.actor);
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, actor, companyId, true);
    const company = await one(ctx.db, "SELECT * FROM market.companies WHERE id=$1 FOR UPDATE", [companyId]);
    requireValue(!["approved", "pending"].includes(company.verification_status), 409, "VERIFICATION_STATE", "This business is already approved or awaiting review.");
    const body = await ctx.body(z.object({ file_ids: z.array(id).min(1).max(10).refine(ids => new Set(ids).size === ids.length) }).strict());
    const files = await ctx.db.query("SELECT id FROM market.files WHERE id=ANY($1::uuid[]) AND company_id=$2 AND purpose='verification' AND state='ready' FOR SHARE", [body.file_ids, companyId]);
    requireValue(files.rows.length === body.file_ids.length, 422, "INVALID_DOCUMENTS", "Use confirmed verification documents from this business.");
    const verification = await one(ctx.db, "INSERT INTO market.verifications(company_id,submitted_by) VALUES($1,$2) RETURNING *", [companyId, actor.id]);
    for (const fileId of body.file_ids) await ctx.db.query("INSERT INTO market.verification_files VALUES($1,$2)", [verification.id, fileId]);
    await ctx.db.query("UPDATE market.companies SET verification_status='pending' WHERE id=$1", [companyId]);
    await audit(ctx.db, "verification.submitted", verification.id);
    return verification;
  }),
  route("GET", "/admin/verifications", "admin", "Business verification queue", async ctx => {
    adminOnly(ctx.actor);
    const state = parse(z.enum(["pending", "approved", "rejected", "changes_requested"]).optional(), ctx.query.state);
    return paginate(ctx.db, `SELECT v.*,c.name,c.kind FROM market.verifications v JOIN market.companies c ON c.id=v.company_id
      WHERE ($1::text IS NULL OR v.state=$1) ORDER BY v.submitted_at,v.id`, [state ?? null], ctx.query);
  }),
  route("GET", "/companies/:companyId/verifications/:verificationId", "company-member", "Own verification evidence and review detail", async ctx => {
    const companyId = param(ctx, "companyId");
    await companyAccess(ctx.db, ctx.actor, companyId);
    const submission = await one(ctx.db, "SELECT * FROM market.verifications WHERE id=$1 AND company_id=$2", [param(ctx, "verificationId"), companyId]);
    const files = (await ctx.db.query(`SELECT f.id,f.filename,f.mime_type,f.state,f.expected_size
      FROM market.verification_files v JOIN market.files f ON f.id=v.file_id
      WHERE v.verification_id=$1 AND f.company_id=$2 ORDER BY f.id`, [submission.id, companyId])).rows;
    return { ...submission, files };
  }),
  route("GET", "/admin/verifications/:verificationId", "admin", "Review submitted company evidence", async ctx => {
    adminOnly(ctx.actor);
    const submission = await one(ctx.db, `SELECT v.*,c.name,c.kind,c.tax_id,c.status AS company_status
      FROM market.verifications v JOIN market.companies c ON c.id=v.company_id WHERE v.id=$1`, [param(ctx, "verificationId")]);
    const files = (await ctx.db.query(`SELECT f.id,f.filename,f.mime_type,f.state,f.expected_size
      FROM market.verification_files v JOIN market.files f ON f.id=v.file_id
      WHERE v.verification_id=$1 AND f.company_id=$2 ORDER BY f.id`, [submission.id, submission.company_id])).rows;
    return { ...submission, files };
  }),
  route("POST", "/admin/verifications/:verificationId/decision", "admin", "Review verification", async ctx => {
    const actor = adminOnly(ctx.actor);
    const body = await ctx.body(z.object({
      decision: z.enum(["approved", "rejected", "changes_requested"]),
      note: z.string().trim().min(1).max(2000),
    }).strict());
    const verificationId = param(ctx, "verificationId");
    const initial = await one(ctx.db, "SELECT company_id FROM market.verifications WHERE id=$1", [verificationId]);
    await ctx.db.query("SELECT id FROM market.companies WHERE id=$1 FOR UPDATE", [initial.company_id]);
    const verification = await one(ctx.db, "SELECT * FROM market.verifications WHERE id=$1 FOR UPDATE", [verificationId]);
    requireValue(verification.state === "pending", 409, "ALREADY_REVIEWED", "This submission has already been reviewed.");
    requireValue(verification.submitted_by !== actor.id, 403, "SELF_APPROVAL", "An administrator cannot review their own submission.");
    const result = await one(ctx.db, "UPDATE market.verifications SET state=$2,note=$3,reviewed_by=$4,reviewed_at=now() WHERE id=$1 RETURNING *",
      [verificationId, body.decision, body.note, actor.id]);
    await ctx.db.query("UPDATE market.companies SET verification_status=$2 WHERE id=$1", [verification.company_id, body.decision]);
    await audit(ctx.db, "verification.reviewed", verificationId, { decision: body.decision });
    return result;
  }),
  route("GET", "/admin/users", "admin", "User oversight", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT id,display_name,status,created_at FROM market.profiles ORDER BY created_at,id", [], ctx.query);
  }),
  route("PATCH", "/admin/users/:userId/status", "admin", "Suspend/reactivate user", async ctx => {
    const actor = adminOnly(ctx.actor);
    const userId = param(ctx, "userId");
    requireValue(userId !== actor.id, 409, "SELF_SUSPENSION", "An administrator cannot change their own status.");
    const body = await ctx.body(z.object({ status: z.enum(["active", "suspended"]) }).strict());
    const result = await one(ctx.db, "UPDATE market.profiles SET status=$2 WHERE id=$1 RETURNING id,display_name,status", [userId, body.status]);
    await audit(ctx.db, "user.status_changed", userId, { status: body.status });
    return result;
  }),
  route("GET", "/admin/companies", "admin", "Business oversight", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT * FROM market.companies ORDER BY created_at,id", [], ctx.query);
  }),
  route("PATCH", "/admin/companies/:companyId/status", "admin", "Suspend/reactivate business", async ctx => {
    adminOnly(ctx.actor);
    const companyId = param(ctx, "companyId");
    const body = await ctx.body(z.object({ status: z.enum(["active", "suspended"]) }).strict());
    const result = await one(ctx.db, "UPDATE market.companies SET status=$2 WHERE id=$1 RETURNING *", [companyId, body.status]);
    await audit(ctx.db, "company.status_changed", companyId, { status: body.status });
    return result;
  }),
  route("GET", "/admin/audit-events", "admin", "Audit log", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, "SELECT * FROM market.audit_events ORDER BY created_at DESC,id", [], ctx.query);
  }),
];

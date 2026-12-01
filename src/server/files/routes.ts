import { z } from "zod";
import { createHash } from "node:crypto";
import { buyerCatalogueCompany, companyAccess, signedIn } from "../auth.ts";
import { route, readBytes } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { audit } from "../shared/audit.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { one, param } from "../shared/queries.ts";
import { id } from "../shared/validation.ts";
import { checkContent, fileStorage } from "./storage.ts";

const types = {
  "application/pdf": [".pdf"],
  "image/png": [".png"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/webp": [".webp"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
} as const;

export const fileRoutes: Route[] = [
  route("POST", "/files/uploads", "company-owner", "Create constrained private upload intent", async ctx => {
    const actor = signedIn(ctx.actor);
    const body = await ctx.body(z.object({
      company_id: id,
      filename: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/).refine(name => !name.includes("..")),
      purpose: z.enum(["verification", "product_image", "compliance", "rfq"]),
      mime_type: z.enum(Object.keys(types) as [keyof typeof types, ...(keyof typeof types)[]]),
      size: z.number().int().min(12).max(10 * 1024 * 1024),
    }).strict());
    requireValue(body.size <= (process.env.VERCEL ? 4 * 1024 * 1024 : 10 * 1024 * 1024),
      413, "BODY_TOO_LARGE", "Deployment uploads are limited to 4 MiB; use a smaller file.");
    await companyAccess(ctx.db, actor, body.company_id, true);
    const extensions: readonly string[] = types[body.mime_type];
    requireValue(extensions.some(extension => body.filename.toLowerCase().endsWith(extension)), 422, "FILE_EXTENSION", "The filename extension must match the content type.");
    requireValue(body.purpose !== "product_image" || body.mime_type.startsWith("image/"), 422, "IMAGE_REQUIRED", "Product images must be PNG, JPEG or WebP.");
    const file = await one(ctx.db, `INSERT INTO market.files(company_id,uploaded_by,filename,purpose,mime_type,expected_size)
      VALUES($1,$2,$3,$4,$5,$6) RETURNING id,state`, [body.company_id, actor.id, body.filename, body.purpose, body.mime_type, body.size]);
    return { ...file, upload_method: "PUT", upload_path: `/api/v1/files/${file.id}/content`,
      storage: ctx.config.authMode === "supabase" ? "supabase-private" : "local-development" };
  }),
  route("PUT", "/files/:fileId/content", "company-owner", "Upload validated bytes to private storage", async ctx => {
    const fileId = param(ctx, "fileId");
    const file = await one(ctx.db, "SELECT * FROM market.files WHERE id=$1 FOR UPDATE", [fileId]);
    await companyAccess(ctx.db, ctx.actor, file.company_id, true);
    requireValue(["pending", "uploaded"].includes(file.state), 409, "UPLOAD_STATE", "This upload is closed.");
    requireValue(ctx.request.headers.get("content-type")?.split(";")[0] === file.mime_type, 415, "CONTENT_TYPE", "Use the declared content type.");
    const bytes = await readBytes(ctx.request, process.env.VERCEL ? 4 * 1024 * 1024 : 10 * 1024 * 1024);
    requireValue(bytes.length === file.expected_size, 422, "FILE_SIZE", "Uploaded size does not match the upload intent.");
    checkContent(bytes, file.mime_type);
    const hash = await fileStorage(ctx.config).put(fileId, bytes, file.mime_type);
    await ctx.db.query("UPDATE market.files SET state='uploaded',sha256=$2 WHERE id=$1", [fileId, hash]);
    return { id: fileId, state: "uploaded" };
  }),
  route("POST", "/files/:fileId/confirm", "company-owner", "Confirm validated uploaded bytes", async ctx => {
    const fileId = param(ctx, "fileId");
    const file = await one(ctx.db, "SELECT * FROM market.files WHERE id=$1 FOR UPDATE", [fileId]);
    await companyAccess(ctx.db, ctx.actor, file.company_id, true);
    requireValue(["uploaded", "ready"].includes(file.state), 409, "FILE_NOT_UPLOADED", "Upload bytes before confirming.");
    const bytes = await fileStorage(ctx.config).get(fileId);
    requireValue(bytes.length === file.expected_size, 409, "FILE_CORRUPT", "Stored size does not match.");
    requireValue(createHash("sha256").update(bytes).digest("hex") === file.sha256, 409, "FILE_CORRUPT", "Stored checksum does not match.");
    checkContent(bytes, file.mime_type);
    await ctx.db.query("UPDATE market.files SET state='ready' WHERE id=$1", [fileId]);
    return { id: fileId, state: "ready" };
  }),
  route("GET", "/files/:fileId/download", "owner/admin or explicitly public product asset", "Authorised file download", async ctx => {
    const fileId = param(ctx, "fileId");
    const buyerId = parse(id.optional(), ctx.query.buyer_company_id);
    if (buyerId) await buyerCatalogueCompany(ctx.db, ctx.actor, buyerId);
    const file = await one(ctx.db, "SELECT * FROM market.files WHERE id=$1 AND state='ready'", [fileId]);
    const publicFile = await one(ctx.db, "SELECT market_private.public_file($1) OR market_private.rfq_file_access($1) AS allowed", [fileId]);
    if (!publicFile.allowed) await companyAccess(ctx.db, ctx.actor, file.company_id);
    const bytes = await fileStorage(ctx.config).get(fileId);
    requireValue(createHash("sha256").update(bytes).digest("hex") === file.sha256, 409, "FILE_CORRUPT", "Stored checksum does not match.");
    return new Response(new Uint8Array(bytes), { headers: {
      "content-type": file.mime_type,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "content-length": String(bytes.length),
    } });
  }),
  route("DELETE", "/files/:fileId", "company-owner", "Soft-delete an unreferenced file", async ctx => {
    const fileId = param(ctx, "fileId");
    const file = await one(ctx.db, "SELECT * FROM market.files WHERE id=$1 FOR UPDATE", [fileId]);
    await companyAccess(ctx.db, ctx.actor, file.company_id, true);
    const references = await ctx.db.query(`SELECT 1 FROM market.product_files WHERE file_id=$1
      UNION ALL SELECT 1 FROM market.verification_files WHERE file_id=$1
      UNION ALL SELECT 1 FROM market.rfq_files WHERE file_id=$1`, [fileId]);
    requireValue(references.rows.length === 0, 409, "FILE_IN_USE", "Detach this file before deleting it.");
    await ctx.db.query("UPDATE market.files SET state='deleted' WHERE id=$1", [fileId]);
    await audit(ctx.db, "file.deleted", fileId);
    // Physical cleanup is separate so a failed DB commit cannot destroy a live file.
    return { deleted: true, physical_cleanup: "pending" };
  }),
];

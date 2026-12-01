import { z } from "zod";
import { companyAccess, signedIn, supplierCompany } from "../auth.ts";
import { buyerAccess, now } from "../commerce/shared.ts";
import { cart, addCartLine } from "../buying/routes.ts";
import { lineInput } from "../commerce/prices.ts";
import type { Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { parse, requireValue, safeError } from "../shared/errors.ts";
import { id } from "../shared/validation.ts";
import { exportCsv, readCsv } from "./csv.ts";
import { applyCatalogue, applyTiers, headers, importAccess, importType, validateImport } from "./service.ts";

export const importRoutes: Route[] = [
  route("POST", "/imports", "buyer-member/supplier-owner", "Upload bounded CSV for explicit preview/apply", async ctx => {
    const actor = signedIn(ctx.actor);
    const body = await ctx.body(z.object({ company_id: id, type: importType, csv: z.string().min(1).max(131072) }).strict());
    requireValue(Buffer.byteLength(body.csv) <= 131072, 422, "CSV_SIZE", "Use at most 128 KiB.");
    if (body.type === "buyer_order") await buyerAccess(ctx, body.company_id);
    else await supplierCompany(ctx.db, actor, body.company_id);
    return one(ctx.db, `INSERT INTO market.import_jobs(company_id,created_by,type,csv_text) VALUES($1,$2,$3,$4)
      RETURNING id,type,state,created_at`, [body.company_id, actor.id, body.type, body.csv]);
  }),
  route("GET", "/imports", "company-member", "Own company import history", async ctx => {
    signedIn(ctx.actor);
    const companyId = ctx.query.company_id === undefined ? null : parse(id, ctx.query.company_id);
    if (companyId) await companyAccess(ctx.db, ctx.actor, companyId);
    return paginate(ctx.db, `SELECT id,company_id,created_by,type,state,summary,created_at FROM market.import_jobs
      WHERE ($1::uuid IS NULL OR company_id=$1) ORDER BY created_at DESC,id`, [companyId], ctx.query);
  }),
  route("GET", "/imports/:importId", "company-member", "Import validation/apply status", async ctx => {
    signedIn(ctx.actor);
    const job = await one(ctx.db, `SELECT id,company_id,created_by,type,state,validation_hash,summary,applied_result,
      created_at,validated_at,applied_at FROM market.import_jobs WHERE id=$1`, [param(ctx, "importId")]);
    await companyAccess(ctx.db, ctx.actor, job.company_id);
    return job;
  }),
  route("GET", "/imports/:importId/rows", "company-member", "Row-level validation results", async ctx => {
    signedIn(ctx.actor);
    const job = await one(ctx.db, "SELECT company_id FROM market.import_jobs WHERE id=$1", [param(ctx, "importId")]);
    await companyAccess(ctx.db, ctx.actor, job.company_id);
    return paginate(ctx.db, "SELECT row_number,source_line,valid,errors,preview FROM market.import_rows WHERE import_id=$1 ORDER BY row_number", [param(ctx, "importId")], ctx.query);
  }),
  route("POST", "/imports/:importId/validate", "import-uploader", "Validate CSV without catalogue/cart mutation", async ctx => {
    const job = await one(ctx.db, "SELECT * FROM market.import_jobs WHERE id=$1 FOR UPDATE", [param(ctx, "importId")]);
    await importAccess(ctx, job, true);
    requireValue(!["applied", "cancelled"].includes(job.state), 409, "IMPORT_STATE", "This import is closed.");
    await ctx.db.query("SAVEPOINT import_validation");
    let validation: Awaited<ReturnType<typeof validateImport>>;
    try {
      validation = await validateImport(ctx, job);
      await ctx.db.query("RELEASE SAVEPOINT import_validation");
    } catch (error) {
      await ctx.db.query("ROLLBACK TO SAVEPOINT import_validation");
      await ctx.db.query("RELEASE SAVEPOINT import_validation");
      const safe = safeError(error);
      if (safe.status >= 500) throw error;
      const line = Math.max(1, Number((safe.details as { line?: number })?.line) || 1);
      const errors = [{ field: "csv", code: safe.code, message: safe.message }];
      await ctx.db.query("DELETE FROM market.import_rows WHERE import_id=$1", [job.id]);
      await ctx.db.query(`INSERT INTO market.import_rows(import_id,row_number,source_line,data,valid,errors)
        VALUES($1,1,$2,'{}',false,$3)`, [job.id, line, JSON.stringify(errors)]);
      const summary = { total: 0, valid: 0, invalid: 1, file_error: true };
      await ctx.db.query("UPDATE market.import_jobs SET state='invalid',validation_hash=NULL,summary=$2,validated_at=$3 WHERE id=$1",
        [job.id, JSON.stringify(summary), now(ctx)]);
      return { id: job.id, state: "invalid", validation_hash: null, summary, rows: [{ row: 1, line, valid: false, errors }] };
    }
    await ctx.db.query("DELETE FROM market.import_rows WHERE import_id=$1", [job.id]);
    for (const row of validation.rows) await ctx.db.query(`INSERT INTO market.import_rows(import_id,row_number,source_line,data,valid,errors,preview)
      VALUES($1,$2,$3,$4,$5,$6,$7)`, [job.id, row.row, row.line, JSON.stringify(row.data), row.valid, JSON.stringify(row.errors), row.preview ? JSON.stringify(row.preview) : null]);
    const summary = { total: validation.rows.length, valid: validation.rows.filter(row => row.valid).length, invalid: validation.rows.filter(row => !row.valid).length };
    await ctx.db.query("UPDATE market.import_jobs SET state=$2,validation_hash=$3,summary=$4,validated_at=$5 WHERE id=$1",
      [job.id, validation.valid ? "validated" : "invalid", validation.hash, JSON.stringify(summary), now(ctx)]);
    return { id: job.id, state: validation.valid ? "validated" : "invalid", validation_hash: validation.hash, summary, rows: validation.rows.map(({ data: _data, ...row }) => row) };
  }),
  route("POST", "/imports/:importId/apply", "import-uploader", "Apply a reviewed, revalidated import atomically", async ctx => {
    const body = await ctx.body(z.object({ validation_hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict());
    const job = await one(ctx.db, "SELECT * FROM market.import_jobs WHERE id=$1 FOR UPDATE", [param(ctx, "importId")]);
    await importAccess(ctx, job, true);
    if (job.state === "applied") {
      requireValue(body.validation_hash === job.validation_hash, 409, "IMPORT_CHANGED", "Validation identity does not match.");
      return job.applied_result;
    }
    requireValue(job.state === "validated" && body.validation_hash === job.validation_hash, 409, "IMPORT_NOT_VALIDATED", "Review a valid preview before applying.");
    // Lock the catalogue rows before revalidation/application. Sorted locking
    // prevents competing bounded imports from taking opposite product locks.
    if (job.type !== "buyer_order") {
      const format = headers[job.type as "catalogue" | "price_tiers"];
      const skus = readCsv(job.csv_text, format.allowed, format.required).map(row => row.data.sku);
      await ctx.db.query("SELECT id FROM market.products WHERE supplier_id=$1 AND sku=ANY($2::text[]) ORDER BY id FOR UPDATE", [job.company_id, skus]);
    }
    else {
      const format = headers.buyer_order;
      const rows = readCsv(job.csv_text, format.allowed, format.required);
      const productIds = rows.map(row => row.data.product_id).filter(Boolean);
      const skus = rows.map(row => row.data.sku).filter(Boolean);
      await ctx.db.query(`SELECT id FROM market.products WHERE id=ANY($1::uuid[]) OR sku=ANY($2::text[]) ORDER BY id FOR SHARE`, [productIds, skus]);
    }
    // Commission settings are part of the reviewed buyer price.
    await ctx.db.query("SELECT pg_advisory_xact_lock(52617002)");
    const validation = await validateImport(ctx, job);
    requireValue(validation.valid && validation.hash === job.validation_hash, 409, "IMPORT_CHANGED", "Data changed since preview. Validate and review again.");
    const results = [];
    const ownCart = job.type === "buyer_order" ? await cart(ctx, job.company_id) : null;
    for (const operation of validation.operations) {
      if (operation.kind === "buyer_order") results.push(await addCartLine(ctx, ownCart!.id, parse(lineInput, operation.body)));
      else if (operation.kind === "catalogue") results.push(await applyCatalogue(ctx, operation.product_id, operation.body));
      else results.push(await applyTiers(ctx, operation.product_id!, operation.body));
    }
    const result = { id: job.id, state: "applied", applied_operations: results.length, cart_id: ownCart?.id ?? null };
    await ctx.db.query("UPDATE market.import_jobs SET state='applied',applied_result=$2,applied_at=$3 WHERE id=$1", [job.id, JSON.stringify(result), now(ctx)]);
    return result;
  }),
  route("POST", "/imports/:importId/cancel", "import-uploader", "Cancel uncommitted import work", async ctx => {
    const job = await one(ctx.db, "SELECT * FROM market.import_jobs WHERE id=$1 FOR UPDATE", [param(ctx, "importId")]);
    await importAccess(ctx, job, true);
    requireValue(job.state !== "applied", 409, "IMPORT_APPLIED", "Applied imports cannot be cancelled.");
    await ctx.db.query("UPDATE market.import_jobs SET state='cancelled' WHERE id=$1", [job.id]);
    return { id: job.id, state: "cancelled" };
  }),
  route("GET", "/import-templates/:type", "signed-in", "CSV column specification and template", async ctx => {
    signedIn(ctx.actor);
    const type = parse(importType, ctx.params.type);
    return { type, headers: headers[type], template: exportCsv([], headers[type].allowed),
      note: type === "catalogue" ? "One row per SKU. product is a JSON object matching the manual product API; supplier_id and sku are excluded." : "JSON configuration cells must be CSV-quoted." };
  }),
];

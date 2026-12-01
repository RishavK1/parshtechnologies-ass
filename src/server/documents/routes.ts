import { createHash } from "node:crypto";
import { z } from "zod";
import { adminOnly, signedIn } from "../auth.ts";
import { buyerAccess, partyAccess, scopedOrder } from "../commerce/shared.ts";
import { command } from "../commerce/shared.ts";
import type { Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { one, param } from "../shared/queries.ts";
import { requireValue } from "../shared/errors.ts";
import { documentType, requestDocument } from "./service.ts";
import { documentStorage } from "./storage.ts";
import { audit } from "../shared/audit.ts";

export const documentRoutes: Route[] = [
  route("GET", "/orders/:orderId/documents", "buyer/supplier-member/admin", "Order documents and generation status", async ctx => {
    const { order } = await scopedOrder(ctx, param(ctx, "orderId"));
    return (await ctx.db.query(`SELECT id,type,version,series_number,state,filename,error_code,created_at
      FROM market.documents WHERE checkout_id=$1 ORDER BY type,version`, [order.checkout_id])).rows;
  }),
  route("POST", "/orders/:orderId/documents", "buyer/supplier-member/admin", "Request eligible document generation", async ctx => {
    const { order } = await scopedOrder(ctx, param(ctx, "orderId"), true);
    const body = await ctx.body(z.object({ type: documentType }).strict());
    const doc = await requestDocument(ctx, order.checkout_id, body.type);
    return { id: doc.id, state: doc.state, filename: doc.filename, version: doc.version };
  }),
  route("POST", "/checkouts/:checkoutId/proforma", "buyer-member", "Request an accepted checkout proforma", async ctx => {
    signedIn(ctx.actor);
    const checkout = await one(ctx.db, "SELECT * FROM market.checkouts WHERE id=$1", [param(ctx, "checkoutId")]);
    await buyerAccess(ctx, checkout.buyer_id);
    const doc = await requestDocument(ctx, checkout.id, "proforma");
    return { id: doc.id, state: doc.state, filename: doc.filename };
  }),
  route("GET", "/documents/:documentId/download", "buyer/supplier-member/admin", "Reauthorised checksum-verified PDF download", async ctx => {
    signedIn(ctx.actor);
    const doc = await one(ctx.db, "SELECT * FROM market.documents WHERE id=$1", [param(ctx, "documentId")]);
    const checkout = await one(ctx.db, "SELECT buyer_id,supplier_id FROM market.checkouts WHERE id=$1", [doc.checkout_id]);
    await partyAccess(ctx, checkout.buyer_id, checkout.supplier_id);
    requireValue(["generated", "superseded"].includes(doc.state) && doc.object_key, 409, "DOCUMENT_NOT_READY", "Document generation is not complete.");
    try {
      const bytes = await documentStorage(ctx.config).get(doc.object_key);
      requireValue(createHash("sha256").update(bytes).digest("hex") === doc.sha256, 503, "FILE_UNAVAILABLE", "Stored document checksum failed.");
      return new Response(new Uint8Array(bytes), { headers: { "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${doc.filename}"`, "content-length": String(bytes.length) } });
    } catch (error) {
      // Commit failure visibility before returning a safe error response.
      await ctx.db.query("SELECT market_private.document_missing($1)", [doc.id]);
      return Response.json({ error: { code: "FILE_UNAVAILABLE", message: "Document bytes are unavailable; ask an administrator to retry generation." } }, { status: 503 });
    }
  }),
  route("POST", "/admin/documents/:documentId/retry", "admin", "Retry a failed document without changing its identity", async ctx => {
    adminOnly(ctx.actor);
    const doc = await one(ctx.db, "SELECT * FROM market.documents WHERE id=$1 FOR UPDATE", [param(ctx, "documentId")]);
    requireValue(doc.state === "failed", 409, "RETRY_STATE", "Only a failed document can be retried.");
    await ctx.db.query("UPDATE market.documents SET state='pending',error_code=NULL WHERE id=$1", [doc.id]);
    const job = await ctx.db.query(`UPDATE market.background_jobs SET state='pending',attempts=0,lease_token=NULL,lease_until=NULL,run_at=now(),last_error_code=NULL
      WHERE kind='document' AND entity_id=$1 AND state<>'running' RETURNING id`, [doc.id]);
    requireValue(job.rows.length, 409, "JOB_RUNNING", "The document job is already running.");
    await audit(ctx.db, "document.retry_requested", doc.id);
    return { id: doc.id, state: "pending" };
  }),
  route("POST", "/admin/documents/:documentId/revisions", "admin", "Create an explicit versioned document correction", async ctx => {
    adminOnly(ctx.actor);
    const old = await one(ctx.db, "SELECT * FROM market.documents WHERE id=$1", [param(ctx, "documentId")]);
    const body = await ctx.body(z.object({ reason: z.string().trim().min(3).max(1000) }).strict());
    return command(ctx, `document-revision:${old.id}`, body, async () => {
      await ctx.db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,41))", [`document:${old.checkout_id}:${old.type}`]);
      const latest = await one(ctx.db, "SELECT id FROM market.documents WHERE checkout_id=$1 AND type=$2 ORDER BY version DESC LIMIT 1", [old.checkout_id, old.type]);
      requireValue(latest.id === old.id, 409, "STALE_DOCUMENT", "Revise the latest issued version.");
      const doc = await requestDocument(ctx, old.checkout_id, old.type, body.reason);
      await audit(ctx.db, "document.revision_requested", doc.id, { previous_id: old.id, reason: body.reason });
      return { id: doc.id, version: doc.version, state: doc.state };
    });
  }),
];

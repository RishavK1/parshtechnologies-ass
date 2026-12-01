import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { adminOnly } from "../auth.ts";
import { route } from "../http/router.ts";
import type { Route } from "../http/router.ts";
import { one, paginate, param } from "../shared/queries.ts";
import { parse, requireValue } from "../shared/errors.ts";
import { runWorker } from "./worker.ts";
import { audit } from "../shared/audit.ts";

export const jobRoutes: Route[] = [
  route("POST", "/internal/jobs/run", "worker-secret", "Run a bounded authenticated worker batch", async ctx => {
    const expected = ctx.config.workerSecret;
    const supplied = ctx.request.headers.get("x-worker-secret") ?? "";
    requireValue(supplied.length >= 32, 401, "WORKER_AUTH_REQUIRED", "Valid worker authentication is required.");
    requireValue(expected && expected.length >= 32, 503, "WORKER_NOT_CONFIGURED", "Worker authentication is not configured.");
    requireValue(Buffer.byteLength(expected) === Buffer.byteLength(supplied) &&
      timingSafeEqual(Buffer.from(expected), Buffer.from(supplied)), 401, "WORKER_AUTH_REQUIRED", "Valid worker authentication is required.");
    const body = await ctx.body(z.object({ limit: z.number().int().min(1).max(25).default(10) }).strict());
    ctx.afterCommit(() => runWorker(ctx, body.limit));
    return { state: "starting" };
  }),
  route("GET", "/admin/jobs", "admin", "Durable job state and failure codes", async ctx => {
    adminOnly(ctx.actor);
    const input = parse(z.object({ state: z.enum(["pending", "running", "completed", "failed"]).optional(),
      kind: z.enum(["document", "notification"]).optional() }), ctx.query);
    return paginate(ctx.db, `SELECT id,kind,entity_id,state,attempts,max_attempts,run_at,lease_until,last_error_code,created_at,completed_at
      FROM market.background_jobs WHERE ($1::text IS NULL OR state=$1) AND ($2::text IS NULL OR kind=$2)
      ORDER BY created_at DESC,id`, [input.state ?? null, input.kind ?? null], ctx.query);
  }),
  route("GET", "/admin/jobs/:jobId", "admin", "Redacted job detail and document context", async ctx => {
    adminOnly(ctx.actor);
    const job = await one(ctx.db, `SELECT id,kind,entity_id,state,attempts,max_attempts,run_at,lease_until,last_error_code,created_at,completed_at
      FROM market.background_jobs WHERE id=$1`, [param(ctx, "jobId")]);
    const document = job.kind === "document" ? (await ctx.db.query(`SELECT id,checkout_id,order_id,type,version,series_number,
      state,filename,error_code,created_at FROM market.documents WHERE id=$1`, [job.entity_id])).rows[0] ?? null : null;
    return { ...job, document };
  }),
  route("GET", "/admin/events/failed", "admin", "Poisoned event diagnostics", async ctx => {
    adminOnly(ctx.actor);
    return paginate(ctx.db, `SELECT f.event_id,f.error_code,f.attempts,e.kind,e.entity_id FROM market.event_failures f
      JOIN market.domain_events e ON e.id=f.event_id ORDER BY f.event_id`, [], ctx.query);
  }),
  route("GET", "/admin/events/:eventId", "admin", "Event dispatch metadata without private payload", async ctx => {
    adminOnly(ctx.actor);
    return one(ctx.db, `SELECT e.id,e.kind,e.entity_id,e.created_at,f.error_code,f.attempts,c.processed_at
      FROM market.domain_events e LEFT JOIN market.event_failures f ON f.event_id=e.id
      LEFT JOIN market.event_consumptions c ON c.event_id=e.id WHERE e.id=$1`, [param(ctx, "eventId")]);
  }),
  route("POST", "/admin/events/:eventId/retry", "admin", "Retry failed event dispatch after correcting its cause", async ctx => {
    adminOnly(ctx.actor);
    const result = await one(ctx.db, "UPDATE market.event_failures SET attempts=0 WHERE event_id=$1 RETURNING event_id", [param(ctx, "eventId")]);
    await audit(ctx.db, "event.retry_requested", result.event_id);
    return { ...result, state: "pending" };
  }),
  route("POST", "/admin/jobs/:jobId/retry", "admin", "Explicitly retry an exhausted job", async ctx => {
    adminOnly(ctx.actor);
    const job = await one(ctx.db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [param(ctx, "jobId")]);
    requireValue(job.state === "failed", 409, "RETRY_STATE", "Only failed jobs can be manually retried.");
    await ctx.db.query("UPDATE market.background_jobs SET state='pending',attempts=0,run_at=now(),lease_until=NULL,lease_token=NULL,last_error_code=NULL WHERE id=$1", [job.id]);
    if (job.kind === "document") await ctx.db.query("UPDATE market.documents SET state='pending',error_code=NULL WHERE id=$1", [job.entity_id]);
    await audit(ctx.db, "job.retry_requested", job.id);
    return { id: job.id, state: "pending" };
  }),
  route("GET", "/admin/notifications", "admin", "Redacted recorded-not-delivered notification audit", async ctx => {
    adminOnly(ctx.actor);
    const input = parse(z.object({ state: z.enum(["pending", "recorded", "failed", "accepted", "uncertain"]).optional() }), ctx.query);
    return paginate(ctx.db, `SELECT id,event_id,recipient_company_id,state,provider_reference,last_error_code,created_at,recorded_at
      FROM market.notification_outbox WHERE ($1::text IS NULL OR state=$1) ORDER BY created_at DESC,id`, [input.state ?? null], ctx.query);
  }),
  route("GET", "/admin/notifications/:notificationId", "admin", "Redacted per-recipient SMTP acceptance audit", async ctx => {
    adminOnly(ctx.actor);
    const notification = await one(ctx.db, `SELECT id,event_id,recipient_company_id,state,provider_reference,last_error_code,created_at,recorded_at
      FROM market.notification_outbox WHERE id=$1`, [param(ctx, "notificationId")]);
    const deliveries = await paginate(ctx.db, `SELECT user_id,state,accepted_at FROM market.notification_deliveries
      WHERE notification_id=$1 ORDER BY user_id`, [notification.id], ctx.query);
    return { ...notification, deliveries, delivery_semantics: "accepted means SMTP acceptance, not inbox delivery; sending/uncertain require manual review, not blind resend" };
  }),
  route("POST", "/admin/notifications/:notificationId/retry", "admin", "Retry a failed notification job", async ctx => {
    adminOnly(ctx.actor);
    const row = await one(ctx.db, "SELECT * FROM market.notification_outbox WHERE id=$1 FOR UPDATE", [param(ctx, "notificationId")]);
    requireValue(row.state === "failed", 409, "RETRY_STATE", "Only failed notifications can be retried.");
    await ctx.db.query("UPDATE market.notification_outbox SET state='pending',last_error_code=NULL WHERE id=$1", [row.id]);
    const job = await ctx.db.query(`UPDATE market.background_jobs SET state='pending',attempts=0,run_at=now(),lease_until=NULL,lease_token=NULL
      WHERE kind='notification' AND entity_id=$1 AND state<>'running' RETURNING id`, [row.id]);
    requireValue(job.rows.length, 409, "JOB_RUNNING", "The job is already running.");
    await audit(ctx.db, "notification.retry_requested", row.id);
    return { id: row.id, state: "pending" };
  }),
];

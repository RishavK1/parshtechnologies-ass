import { randomUUID, createHash } from "node:crypto";
import type { Context } from "../http/router.ts";
import type { Db } from "../database.ts";
import { now } from "../commerce/shared.ts";
import { one } from "../shared/queries.ts";
import { safeError, requireValue } from "../shared/errors.ts";
import { requestDocument, documentLines } from "../documents/service.ts";
import { renderPdf } from "../documents/pdf.ts";
import { documentStorage } from "../documents/storage.ts";
import { notificationText, recipients } from "./notifications.ts";
import { fileStorage } from "../files/storage.ts";
import { EmailDeliveryError, sendEmail } from "./email.ts";

export type Job = {
  id: string; entity_id: string; kind: "document" | "notification";
  state: string; attempts: number; max_attempts: number; lease_token: string;
};

async function workerIdentity(db: Db) {
  await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ internal: "jobs" })]);
}
export async function workerTransaction<T>(ctx: Context, work: (db: Db) => Promise<T>) {
  return ctx.withTransaction(async db => { await workerIdentity(db); return work(db); });
}

export async function consumeEvents(ctx: Context, limit: number) {
  return workerTransaction(ctx, async db => {
    const lock = await one(db, "SELECT pg_try_advisory_xact_lock(52617030) AS acquired");
    if (!lock.acquired) return 0;
    const events = await db.query(`SELECT e.* FROM market.domain_events e WHERE NOT EXISTS(
      SELECT 1 FROM market.event_consumptions c WHERE c.event_id=e.id)
      AND NOT EXISTS(SELECT 1 FROM market.event_failures f WHERE f.event_id=e.id AND f.attempts>=3)
      ORDER BY e.created_at,e.id LIMIT $1`, [limit]);
    for (const event of events.rows) {
      await db.query("SAVEPOINT event_work");
      try {
        if (event.kind === "documents.requested" || event.kind === "packing_list.requested") {
          const order = await one(db, "SELECT checkout_id,state FROM market.orders WHERE id=$1", [event.entity_id]);
          if (order.state !== "cancelled") {
            const types = event.kind === "packing_list.requested" ? ["packing_list"] : event.payload.types;
            for (const type of types) await requestDocument({ ...ctx, db }, order.checkout_id, type);
          }
        }
        const text = notificationText(event.kind, event.entity_id, Boolean(ctx.config.smtp));
        if (text) for (const company of await recipients(db, event)) {
          const notification = await one(db, `INSERT INTO market.notification_outbox(event_id,recipient_company_id,subject,body)
            VALUES($1,$2,$3,$4) ON CONFLICT(event_id,recipient_company_id) DO UPDATE SET event_id=EXCLUDED.event_id RETURNING id`,
          [event.id, company, text.subject, text.body]);
          await db.query(`INSERT INTO market.background_jobs(dedupe_key,kind,entity_id,run_at)
            VALUES($1,'notification',$2,$3) ON CONFLICT(dedupe_key) DO NOTHING`, [`notification:${notification.id}`, notification.id, now(ctx)]);
        }
        await db.query("INSERT INTO market.event_consumptions(event_id) VALUES($1)", [event.id]);
      } catch (error) {
        await db.query("ROLLBACK TO SAVEPOINT event_work");
        // Retain poisoned/legacy event evidence instead of blocking the whole batch.
        await db.query(`INSERT INTO market.event_failures(event_id,error_code) VALUES($1,$2)
          ON CONFLICT(event_id) DO UPDATE SET error_code=EXCLUDED.error_code,attempts=market.event_failures.attempts+1`, [event.id, safeError(error).code]);
      }
      await db.query("RELEASE SAVEPOINT event_work");
    }
    return events.rows.length;
  });
}

export async function claimJob(ctx: Context): Promise<Job | null> {
  return workerTransaction(ctx, async db => {
    const exhausted = await db.query(`UPDATE market.background_jobs SET state='failed',lease_token=NULL,lease_until=NULL,last_error_code='LEASE_EXHAUSTED'
      WHERE id IN(SELECT id FROM market.background_jobs WHERE state='running' AND lease_until<=$1 AND attempts>=max_attempts
        ORDER BY lease_until,id LIMIT 25 FOR UPDATE SKIP LOCKED) RETURNING kind,entity_id`, [now(ctx)]);
    for (const job of exhausted.rows) {
      const table = job.kind === "document" ? "documents" : "notification_outbox";
      await db.query(`UPDATE market.${table} SET state='failed',${job.kind === "document" ? "error_code" : "last_error_code"}='LEASE_EXHAUSTED' WHERE id=$1`, [job.entity_id]);
    }
    const row = (await db.query(`SELECT * FROM market.background_jobs
      WHERE attempts<max_attempts AND ((state='pending' AND run_at<=$1) OR (state='running' AND lease_until<=$1))
      ORDER BY run_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [now(ctx)])).rows[0];
    if (!row) return null;
    return one(db, `UPDATE market.background_jobs SET state='running',attempts=attempts+1,lease_token=$2,lease_until=$3
      WHERE id=$1 RETURNING *`, [row.id, randomUUID(), new Date(now(ctx).getTime() + 120000)]);
  });
}

export async function runClaimedJob(ctx: Context, job: Job) {
  try {
    if (job.kind === "document") {
      const doc = await workerTransaction(ctx, db => one(db, "SELECT * FROM market.documents WHERE id=$1", [job.entity_id]));
      const bytes = await renderPdf(documentLines(doc.input_snapshot), new Date(doc.input_snapshot.issued_at));
      const folder = `orders/${doc.input_snapshot.reference}`;
      // A stale worker writes to its own lease path, never over the winner's
      // committed bytes. Unreferenced attempt objects can be cleaned up later.
      const key = `${folder}/v${doc.version}/${job.lease_token}/${doc.filename}`;
      await documentStorage(ctx.config).put(key, bytes);
      await workerTransaction(ctx, async db => {
        const current = await one(db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [job.id]);
        requireValue(current.state === "running" && current.lease_token === job.lease_token, 409, "LEASE_LOST", "Job ownership changed.");
        await db.query(`UPDATE market.documents d SET state=CASE WHEN EXISTS(SELECT 1 FROM market.documents newer
          WHERE newer.checkout_id=d.checkout_id AND newer.type=d.type AND newer.version>d.version AND newer.state='generated')
          THEN 'superseded' ELSE 'generated' END,object_key=$2,sha256=$3,generated_at=$4,error_code=NULL WHERE id=$1`,
          [doc.id, key, createHash("sha256").update(bytes).digest("hex"), now(ctx)]);
        await db.query(`UPDATE market.documents SET state='superseded' WHERE checkout_id=$1 AND type=$2 AND version<$3 AND state='generated'`,
          [doc.checkout_id, doc.type, doc.version]);
        await db.query("UPDATE market.background_jobs SET state='completed',completed_at=$2,lease_token=NULL,lease_until=NULL WHERE id=$1", [job.id, now(ctx)]);
      });
    } else if (ctx.config.smtp) {
      const contacts = await workerTransaction(ctx, async db => {
        const current = await one(db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [job.id]);
        requireValue(current.state === "running" && current.lease_token === job.lease_token, 409, "LEASE_LOST", "Job ownership changed.");
        const outbox = await one(db, "SELECT * FROM market.notification_outbox WHERE id=$1", [job.entity_id]);
        const result = await db.query("SELECT * FROM market_private.notification_contacts($1)", [outbox.recipient_company_id]);
        return { outbox, rows: result.rows as { user_id: string; email: string }[] };
      });
      const recipients = contacts.rows.filter(row => !/\.(example|invalid|test)$/i.test(row.email.split("@")[1] ?? ""));
      requireValue(recipients.length > 0 && recipients.length <= 20, 503, "EMAIL_RECIPIENTS_UNAVAILABLE", "No valid confirmed company contacts, or too many recipients for a bounded worker batch.");
      const deliveryStarted = Date.now();
      for (const contact of recipients) {
        if (Date.now() - deliveryStarted >= 12000) {
          await workerTransaction(ctx, db => db.query(`UPDATE market.background_jobs
            SET state='pending',attempts=GREATEST(0,attempts-1),run_at=$3,lease_token=NULL,lease_until=NULL
            WHERE id=$1 AND lease_token=$2`, [job.id, job.lease_token, now(ctx)]));
          return { id: job.id, state: "deferred" };
        }
        const delivery = await workerTransaction(ctx, async db => {
          const current = await one(db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [job.id]);
          requireValue(current.state === "running" && current.lease_token === job.lease_token, 409, "LEASE_LOST", "Job ownership changed.");
          const messageId = `<pt-${job.entity_id}-${contact.user_id}@gmail.com>`;
          await db.query(`INSERT INTO market.notification_deliveries(notification_id,user_id,message_id)
            VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [job.entity_id, contact.user_id, messageId]);
          const row = await one(db, "SELECT * FROM market.notification_deliveries WHERE notification_id=$1 AND user_id=$2 FOR UPDATE",
            [job.entity_id, contact.user_id]);
          if (row.state === "accepted") return null;
          requireValue(!["sending", "uncertain"].includes(row.state), 409, "EMAIL_DELIVERY_UNCERTAIN", "A previous send requires manual mailbox review.");
          // Persist before SMTP. A crash after send cannot blindly resend on lease recovery.
          await db.query("UPDATE market.notification_deliveries SET state='sending' WHERE notification_id=$1 AND user_id=$2", [job.entity_id, contact.user_id]);
          return { messageId };
        });
        if (!delivery) continue;
        let smtpAccepted = false;
        try {
          await sendEmail(ctx.config, {
            to: contact.email, subject: contacts.outbox.subject,
            text: contacts.outbox.body.replace("DEMO: recorded locally, not delivered by email.",
              "Assignment demonstration. Payments use test mode."),
            messageId: delivery.messageId,
          });
          smtpAccepted = true;
          await workerTransaction(ctx, db => db.query(`UPDATE market.notification_deliveries SET state='accepted',accepted_at=$3
            WHERE notification_id=$1 AND user_id=$2 AND state='sending'`, [job.entity_id, contact.user_id, now(ctx)]));
        } catch (error) {
          // A database failure after SMTP acceptance must never make a resend safe.
          const uncertain = smtpAccepted || (error instanceof EmailDeliveryError && error.uncertain);
          await workerTransaction(ctx, db => db.query("UPDATE market.notification_deliveries SET state=$3 WHERE notification_id=$1 AND user_id=$2",
            [job.entity_id, contact.user_id, uncertain ? "uncertain" : "failed"]));
          throw uncertain ? new EmailDeliveryError(true) : error;
        }
      }
      await workerTransaction(ctx, async db => {
        const current = await one(db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [job.id]);
        requireValue(current.state === "running" && current.lease_token === job.lease_token, 409, "LEASE_LOST", "Job ownership changed.");
        await db.query("UPDATE market.notification_outbox SET state='accepted',provider_reference=$2,recorded_at=$3,last_error_code=NULL WHERE id=$1",
          [job.entity_id, `gmail-smtp:${job.entity_id}`, now(ctx)]);
        await db.query("UPDATE market.background_jobs SET state='completed',completed_at=$2,lease_token=NULL,lease_until=NULL WHERE id=$1", [job.id, now(ctx)]);
      });
    } else {
      await workerTransaction(ctx, async db => {
        const current = await one(db, "SELECT * FROM market.background_jobs WHERE id=$1 FOR UPDATE", [job.id]);
        requireValue(current.state === "running" && current.lease_token === job.lease_token, 409, "LEASE_LOST", "Job ownership changed.");
        requireValue(ctx.config.environment !== "production" && process.env.NODE_ENV !== "production", 503, "EMAIL_NOT_CONNECTED", "Real email delivery is not connected.");
        await db.query(`UPDATE market.notification_outbox SET state='recorded',provider_reference=$2,recorded_at=$3,last_error_code=NULL WHERE id=$1`,
          [job.entity_id, `local-recording:${job.entity_id}`, now(ctx)]);
        await db.query("UPDATE market.background_jobs SET state='completed',completed_at=$2,lease_token=NULL,lease_until=NULL WHERE id=$1", [job.id, now(ctx)]);
      });
    }
    return { id: job.id, state: "completed" };
  } catch (error) {
    const code = safeError(error).code;
    await workerTransaction(ctx, async db => {
      const result = await db.query(`UPDATE market.background_jobs SET state=CASE WHEN attempts>=max_attempts THEN 'failed' ELSE 'pending' END,
        run_at=$3,lease_token=NULL,lease_until=NULL,last_error_code=$4 WHERE id=$1 AND lease_token=$2 RETURNING state`,
      [job.id, job.lease_token, new Date(now(ctx).getTime() + Math.min(3600000, 1000 * 2 ** job.attempts)), code]);
      if (!result.rows[0]) return;
      if (job.kind === "document") await db.query("UPDATE market.documents SET state='failed',error_code=$2 WHERE id=$1", [job.entity_id, code]);
      else await db.query("UPDATE market.notification_outbox SET state=$3,last_error_code=$2 WHERE id=$1",
        [job.entity_id, code, code === "EMAIL_DELIVERY_UNCERTAIN" ? "uncertain" : "failed"]);
    });
    return { id: job.id, state: "retry_or_failed", error_code: code };
  }
}

export async function runWorker(ctx: Context, limit: number) {
  const consumed = await consumeEvents(ctx, limit);
  const cleaned = await workerTransaction(ctx, async db => {
    const rows = await db.query(`SELECT * FROM market.checkouts WHERE state='pending' AND expires_at<=$1
      ORDER BY expires_at,id LIMIT $2 FOR UPDATE SKIP LOCKED`, [now(ctx), limit]);
    for (const row of rows.rows) {
      await db.query("SELECT market_private.finish_stock($1,false,$2)", [row.id, now(ctx)]);
      await db.query("UPDATE market.checkouts SET state='expired' WHERE id=$1", [row.id]);
    }
    // Versions stay immutable. A shorter expired offer reopens its RFQ for a
    // new counter; the RFQ itself closes only when its deadline has passed.
    await db.query(`UPDATE market.rfqs SET state=CASE WHEN deadline<=$1 THEN 'closed' ELSE 'open' END WHERE id IN(SELECT id FROM market.rfqs
      WHERE state IN ('open','offered','changes_requested') AND (deadline<=$1 OR
        (state='offered' AND EXISTS(SELECT 1 FROM market.offer_versions v WHERE v.rfq_id=market.rfqs.id
          AND v.version=market.rfqs.current_version AND v.expires_at<=$1)))
      ORDER BY deadline,id LIMIT $2 FOR UPDATE SKIP LOCKED)`, [now(ctx), limit]);
    return rows.rows.length;
  });
  const purged = await workerTransaction(ctx, async db => {
    const files = await db.query(`SELECT id FROM market.files WHERE state='deleted' AND purged_at IS NULL
      ORDER BY created_at,id LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
    for (const file of files.rows) {
      await fileStorage(ctx.config).remove(file.id);
      await db.query("UPDATE market.files SET purged_at=$2 WHERE id=$1", [file.id, now(ctx)]);
    }
    return files.rows.length;
  });
  const jobs = [];
  const started = Date.now();
  for (let index = 0; index < limit && Date.now() - started < 15000; index++) {
    const job = await claimJob(ctx);
    if (!job) break;
    jobs.push(await runClaimedJob(ctx, job));
  }
  return { consumed_events: consumed, expired_checkouts: cleaned, purged_files: purged, jobs,
    email_delivery: ctx.config.smtp ? "smtp_acceptance_tracked" : "recorded_only" };
}

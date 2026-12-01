import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access, ownerDb } from "./helpers.ts";
import { consumeEvents } from "../src/server/jobs/worker.ts";
import { createPool, transaction } from "../src/server/database.ts";
import { readConfig } from "../src/server/config.ts";
import type { Context } from "../src/server/http/router.ts";
import { routes } from "../src/server/app.ts";
import { notificationText } from "../src/server/jobs/notifications.ts";

const app = phaseTwoApp();
after(async () => app.close());
async function owner<T>(work: (db: ReturnType<typeof ownerDb>) => Promise<T>) {
  const db = ownerDb(); await db.connect();
  try { return await work(db); } finally { await db.end(); }
}
test("route inventory has unique method/path contracts and role descriptions", () => {
  const keys = routes.map(route => `${route.method} ${route.path}`);
  assert.equal(new Set(keys).size, keys.length);
  for (const route of routes) { assert.ok(route.access.length); assert.ok(route.summary.length); }
});
test("all mandatory notification templates clearly label local recording", () => {
  for (const kind of ["rfq.submitted","offer.created","offer.accepted","order.confirmed","order.packed","order.shipped","order.delivered"]) {
    const text = notificationText(kind, "test-reference");
    assert.ok(text);
    assert.match(text.body, /not delivered/);
    assert.match(text.body, /test-reference/);
  }
  assert.equal(notificationText("unsupported.event", "x"), null);
});
test("admin job/notification retry controls reject wrong states and preserve redacted audit", async () => {
  const eventId = randomUUID();
  const notificationId = randomUUID();
  const jobId = randomUUID();
  await owner(async db => {
    await db.query("INSERT INTO market.domain_events(id,event_key,kind,entity_id,payload) VALUES($1,$2,'test.notification',$3,'{}')", [eventId, randomUUID(), randomUUID()]);
    await db.query("INSERT INTO market.notification_outbox(id,event_id,recipient_company_id,subject,body,state) VALUES($1,$2,$3,'Test','Private body must not appear in audit','failed')", [notificationId, eventId, access.companies.buyer]);
    await db.query("INSERT INTO market.background_jobs(id,dedupe_key,kind,entity_id,state,attempts) VALUES($1,$2,'notification',$3,'failed',3)", [jobId, randomUUID(), notificationId]);
  });
  assert.equal((await app.api("GET", "/admin/jobs", "buyer")).status, 403);
  assert.equal((await app.api("GET", "/admin/jobs", "admin")).status, 200);
  assert.equal((await app.api("GET", "/admin/notifications", "admin")).status, 200);
  const audit = await app.api("GET", "/admin/notifications", "admin");
  assert.ok(audit.data.items.every((row: { body?: string }) => row.body === undefined));
  assert.equal((await app.api("POST", `/admin/notifications/${notificationId}/retry`, "admin")).status, 200);
  assert.equal((await app.api("POST", `/admin/jobs/${jobId}/retry`, "admin")).error.code, "RETRY_STATE");
  await owner(db => db.query("UPDATE market.background_jobs SET state='failed' WHERE id=$1", [jobId]));
  assert.equal((await app.api("POST", `/admin/jobs/${jobId}/retry`, "admin")).status, 200);
});
test("poisoned event failure is retained, capped and explicitly retriable", async () => {
  const eventId = randomUUID();
  await owner(db => db.query(`INSERT INTO market.domain_events(id,event_key,kind,entity_id,payload,created_at)
    VALUES($1,$2,'documents.requested',$3,'{"types":["invoice"]}','1900-01-01')`, [eventId, randomUUID(), randomUUID()]));
  const pool = createPool(readConfig()); const db = await pool.connect();
  const ctx: Context = {
    db, actor: null, config: readConfig(), request: new Request("http://localhost"), params: {}, query: {},
    body: async () => { throw new Error("Unused"); }, afterCommit: () => { throw new Error("Unused"); },
    withTransaction: work => transaction(pool, null, work),
  };
  try {
    for (let i = 0; i < 4; i++) await consumeEvents(ctx, 25);
    const failed = await owner(db => db.query("SELECT * FROM market.event_failures WHERE event_id=$1", [eventId]));
    assert.equal(failed.rows[0].attempts, 3);
    assert.equal((await app.api("GET", "/admin/events/failed", "admin")).status, 200);
    assert.equal((await app.api("POST", `/admin/events/${eventId}/retry`, "admin")).status, 200);
    for (let i = 0; i < 3; i++) await consumeEvents(ctx, 25);
  } finally { db.release(); await pool.end(); }
});
test("new tables isolate documents/import rows and deny anonymous job access", async () => {
  const checkout = await app.buy(await app.product());
  const document = await app.api("POST", `/checkouts/${checkout.id}/proforma`);
  const imported = await app.api("POST", "/imports", "buyer", { company_id: access.companies.buyer, type: "buyer_order", csv: "quantity,configuration\n100,{}" });
  await owner(async db => {
    for (const userId of [null, access.ids.otherBuyer, access.ids.otherSupplier]) {
      await db.query("BEGIN");
      await db.query("SET LOCAL ROLE pt_market_app");
      await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: userId })]);
      assert.equal((await db.query("SELECT * FROM market.documents WHERE id=$1", [document.data.id])).rows.length, 0);
      assert.equal((await db.query("SELECT * FROM market.import_jobs WHERE id=$1", [imported.data.id])).rows.length, 0);
      for (const table of ["background_jobs","notification_outbox","event_consumptions","event_failures"]) {
        assert.equal((await db.query(`SELECT * FROM market.${table}`)).rows.length, 0);
      }
      await db.query("ROLLBACK");
    }
  });
});

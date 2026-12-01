import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readConfig } from "../src/server/config.ts";
import { access, ownerDb } from "./helpers.ts";
import { commerceApp } from "./commerce-helpers.ts";

for (const connection of [readConfig().databaseUrl, process.env.MIGRATION_DATABASE_URL!]) {
  const url = new URL(connection);
  assert.ok(["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname));
  assert.equal(url.pathname, "/pt_market_test");
}
const app = commerceApp();
const { api } = app;
after(async () => app.close());

test("operations admin reads deny non-admins before lookup and validate bounds", async () => {
  for (const path of ["/admin/disputes", `/admin/jobs/${randomUUID()}`,
    `/admin/events/${randomUUID()}`, `/admin/notifications/${randomUUID()}`]) {
    assert.equal((await api("GET", path, "")).status, 401);
    for (const actor of ["buyer", "member", "supplier", "otherBuyer"]) {
      assert.equal((await api("GET", path, actor)).status, 403);
    }
  }
  for (const path of ["/admin/disputes?state=paid", "/admin/disputes?order_id=bad",
    "/admin/disputes?company_id=bad", "/admin/disputes?limit=101", "/admin/jobs?state=sent",
    "/admin/jobs?kind=secret", "/admin/notifications?state=delivered"]) {
    assert.equal((await api("GET", path, "admin")).status, 422, path);
  }
  assert.equal((await api("GET", "/admin/events/failed", "admin")).status, 200);
});

test("global disputes discover cases through bounded state/order/company filters", async () => {
  const checkout = await app.buy(await app.product({ mode: "none" }));
  const funded = await api("POST", `/admin/checkouts/${checkout.id}/credit-approval`, "admin",
    { amount: checkout.snapshot.total, evidence: "Dispute queue fixture" });
  assert.equal(funded.status, 200, JSON.stringify(funded));
  const db = ownerDb(); await db.connect();
  const dispute = randomUUID();
  try {
    await db.query("INSERT INTO market.disputes(id,order_id,opened_by,reason) VALUES($1,$2,$3,$4)",
      [dispute, funded.data.order_id, access.ids.buyer, "Queue discovery fixture"]);
    const queue = await api("GET", `/admin/disputes?state=open&order_id=${funded.data.order_id}&company_id=${access.companies.buyer}&limit=1`, "admin");
    assert.equal(queue.status, 200, JSON.stringify(queue));
    assert.equal(queue.data.total, 1);
    assert.equal(queue.data.items[0].id, dispute);
    assert.equal(queue.data.items[0].buyer_id, access.companies.buyer);
    assert.equal((await api("GET", `/admin/disputes?order_id=${funded.data.order_id}&company_id=${access.companies.otherBuyer}`, "admin")).data.total, 0);
    assert.equal((await api("GET", `/admin/disputes?order_id=${funded.data.order_id}&state=resolved`, "admin")).data.total, 0);
  } finally {
    await db.query("DELETE FROM market.disputes WHERE id=$1", [dispute]);
    await db.end();
  }
});

test("import active company isolation holds even for a member of both companies", async () => {
  const jobs = [];
  for (const actor of ["buyer", "otherBuyer"]) {
    const result = await api("POST", "/imports", actor, { company_id: access.companies[actor], type: "buyer_order",
      csv: "quantity,configuration\n100,{}" });
    assert.equal(result.status, 200, JSON.stringify(result));
    jobs.push(result.data.id);
  }
  assert.equal((await api("GET", "/imports?company_id=bad")).status, 422);
  assert.equal((await api("GET", `/imports?company_id=${access.companies.otherBuyer}`)).status, 404);
  const db = ownerDb(); await db.connect();
  const membership = randomUUID();
  try {
    await db.query("INSERT INTO market.memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'member')",
      [membership, access.companies.otherBuyer, access.ids.buyer]);
    for (const company of [access.companies.buyer, access.companies.otherBuyer]) {
      const queue = await api("GET", `/imports?company_id=${company}`);
      assert.equal(queue.status, 200, JSON.stringify(queue));
      assert.ok(queue.data.items.every((row: { company_id: string }) => row.company_id === company));
      assert.ok(queue.data.items.every((row: { created_by: string }) => Boolean(row.created_by)));
    }
    const detail = await api("GET", `/imports/${jobs[0]}`);
    assert.equal(detail.data.csv_text, undefined);
    await db.query("UPDATE market.companies SET status='suspended' WHERE id=$1", [access.companies.otherBuyer]);
    assert.ok([403, 404].includes((await api("GET", `/imports/${jobs[1]}`)).status));
    assert.ok([403, 404].includes((await api("GET", `/imports/${jobs[1]}/rows`)).status));
  } finally {
    await db.query("UPDATE market.companies SET status='active' WHERE id=$1", [access.companies.otherBuyer]);
    await db.query("DELETE FROM market.memberships WHERE id=$1", [membership]);
    await db.query("DELETE FROM market.import_jobs WHERE id=ANY($1::uuid[])", [jobs]);
    await db.end();
  }
});

test("operation detail projections expose acceptance states but not private delivery payloads", async () => {
  const db = ownerDb(); await db.connect();
  const event = randomUUID(), notification = randomUUID(), job = randomUUID();
  try {
    await db.query("INSERT INTO market.domain_events(id,event_key,kind,entity_id,payload) VALUES($1,$2,'fixture',$1,$3)",
      [event, `contract:${event}`, JSON.stringify({ secret: "PRIVATE_PAYLOAD" })]);
    await db.query(`INSERT INTO market.notification_outbox(id,event_id,recipient_company_id,subject,body,state)
      VALUES($1,$2,$3,'PRIVATE_SUBJECT','PRIVATE_BODY','uncertain')`, [notification, event, access.companies.buyer]);
    await db.query(`INSERT INTO market.notification_deliveries(notification_id,user_id,state,message_id)
      VALUES($1,$2,'uncertain','PRIVATE_MESSAGE_ID')`, [notification, access.ids.buyer]);
    await db.query(`INSERT INTO market.background_jobs(id,dedupe_key,kind,entity_id,lease_token)
      VALUES($1,$2,'notification',$3,$4)`, [job, `contract:${job}`, notification, randomUUID()]);
    const detail = await api("GET", `/admin/notifications/${notification}?limit=1`, "admin");
    assert.equal(detail.status, 200, JSON.stringify(detail));
    assert.equal(detail.data.state, "uncertain");
    assert.equal(detail.data.deliveries.items[0].state, "uncertain");
    assert.equal(detail.data.deliveries.total, 1);
    assert.deepEqual(Object.keys(detail.data.deliveries.items[0]).sort(), ["accepted_at", "state", "user_id"]);
    assert.match(detail.data.delivery_semantics, /not inbox delivery/);
    const jobDetail = await api("GET", `/admin/jobs/${job}`, "admin");
    assert.equal(jobDetail.status, 200, JSON.stringify(jobDetail));
    assert.equal(jobDetail.data.document, null);
    const eventDetail = await api("GET", `/admin/events/${event}`, "admin");
    assert.equal(eventDetail.status, 200, JSON.stringify(eventDetail));
    assert.doesNotMatch(JSON.stringify([detail.data, jobDetail.data, eventDetail.data]),
      /PRIVATE_|lease_token|dedupe_key|"payload"|"body"|"subject"|"message_id"/);
    assert.equal((await api("GET", `/admin/notifications/${notification}?limit=101`, "admin")).status, 422);
    assert.equal((await api("POST", `/admin/notifications/${notification}/retry`, "admin", {})).status, 409);
  } finally {
    await db.query("DELETE FROM market.background_jobs WHERE id=$1", [job]);
    await db.query("DELETE FROM market.notification_deliveries WHERE notification_id=$1", [notification]);
    await db.query("DELETE FROM market.notification_outbox WHERE id=$1", [notification]);
    await db.query("DELETE FROM market.domain_events WHERE id=$1", [event]);
    await db.end();
  }
});

test("supplier settlements validate active company and keep multi-company results isolated", async () => {
  assert.equal((await api("GET", "/supplier/settlements?company_id=bad", "supplier")).status, 422);
  assert.equal((await api("GET", `/supplier/settlements?company_id=${access.companies.otherSupplier}`, "supplier")).status, 404);
  assert.equal((await api("GET", `/supplier/settlements?company_id=${access.companies.buyer}`, "buyer")).status, 403);
  const db = ownerDb(); await db.connect();
  const membership = randomUUID();
  try {
    await db.query("INSERT INTO market.memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'member')",
      [membership, access.companies.otherSupplier, access.ids.supplier]);
    for (const company of [access.companies.supplier, access.companies.otherSupplier]) {
      const queue = await api("GET", `/supplier/settlements?company_id=${company}`, "supplier");
      assert.equal(queue.status, 200, JSON.stringify(queue));
      assert.ok(queue.data.items.every((row: { supplier_id: string }) => row.supplier_id === company));
    }
  } finally {
    await db.query("DELETE FROM market.memberships WHERE id=$1", [membership]);
    await db.end();
  }
});

test("report confirmed-order count excludes cancellations and keeps explicit financial definitions", async () => {
  const report = await api("GET", "/admin/reports/overview", "admin");
  assert.equal(report.status, 200, JSON.stringify(report));
  const db = ownerDb(); await db.connect();
  try {
    const expected = await db.query("SELECT count(*)::integer AS count FROM market.orders WHERE state<>'cancelled'");
    assert.equal(report.data.confirmed_orders, expected.rows[0].count);
    assert.match(report.data.definitions.commission, /not evidence of funds/);
    assert.match(report.data.definitions.date_scope, /Inclusive order creation/);
  } finally { await db.end(); }
});

test("admin category reads include archived records and immutable schema history without weakening public discovery", async () => {
  for (const path of ["/admin/categories", `/admin/categories/${randomUUID()}`]) {
    assert.equal((await api("GET", path, "")).status, 401);
    for (const actor of ["buyer", "member", "supplier"]) {
      assert.equal((await api("GET", path, actor)).status, 403);
    }
  }
  for (const query of ["page=0", "limit=101", "limit=-1"]) {
    assert.equal((await api("GET", `/admin/categories?${query}`, "admin")).status, 422);
  }
  assert.equal((await api("GET", "/admin/categories/not-a-uuid", "admin")).status, 422);
  assert.equal((await api("GET", `/admin/categories/${randomUUID()}`, "admin")).status, 404);
  const created = await api("POST", "/admin/categories", "admin", {
    name: "Operations category read fixture", slug: `contract-${randomUUID()}`,
    definitions: {}, rules: { moq: "1", pack_size: "1", lead_time_days: 0, required_compliance: [] },
  });
  assert.equal(created.status, 200, JSON.stringify(created));
  const categoryId = created.data.id;
  const db = ownerDb(); await db.connect();
  try {
    assert.equal((await api("POST", `/admin/categories/${categoryId}/schemas`, "admin", { definitions: {} })).status, 200);
    assert.equal((await api("PATCH", `/admin/categories/${categoryId}`, "admin", { active: false })).status, 200);
    const detail = await api("GET", `/admin/categories/${categoryId}`, "admin");
    assert.equal(detail.status, 200, JSON.stringify(detail));
    assert.equal(detail.data.active, false);
    assert.deepEqual(detail.data.schemas.map((schema: { version: number }) => schema.version), [2, 1]);
    assert.deepEqual(detail.data.schema, detail.data.schemas[0]);
    assert.equal(detail.data.rules.moq, "1.0000");
    assert.deepEqual(Object.keys(detail.data).sort(), ["active", "id", "name", "rules", "schema", "schemas", "slug"]);
    const queue = await api("GET", "/admin/categories?limit=100", "admin");
    assert.equal(queue.status, 200);
    assert.ok(queue.data.items.some((row: { id: string; active: boolean }) => row.id === categoryId && !row.active));
    assert.equal((await api("GET", `/categories/${categoryId}`, "")).status, 404);
    const publicList = await api("GET", "/categories", "");
    assert.ok(publicList.data.every((row: { id: string }) => row.id !== categoryId));
  } finally {
    await db.query("DELETE FROM market.category_rules WHERE category_id=$1", [categoryId]);
    await db.query("DELETE FROM market.attribute_schemas WHERE category_id=$1", [categoryId]);
    await db.query("DELETE FROM market.categories WHERE id=$1", [categoryId]);
    await db.end();
  }
});

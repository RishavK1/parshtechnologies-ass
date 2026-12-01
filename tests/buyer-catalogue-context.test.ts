import assert from "node:assert/strict";
import test from "node:test";
import { buyerCatalogueCompany } from "../src/server/auth.ts";
import { transaction } from "../src/server/database.ts";
import type { Db } from "../src/server/database.ts";
import type { Context } from "../src/server/http/router.ts";
import { catalogueRoutes } from "../src/server/catalogue/routes.ts";
import { pricingRoutes } from "../src/server/pricing/routes.ts";
import { fileRoutes } from "../src/server/files/routes.ts";

const buyerId = "89cf19d8-40eb-47e6-b03b-1ffd568156b0";
const actor = { id: "dual-role-user", status: "active", isAdmin: false };
function fakeDb(company?: Record<string, unknown>) {
  const calls: { sql: string; args?: unknown[] }[] = [];
  const db = { query: async (sql: string, args?: unknown[]) => {
    calls.push({ sql, args });
    return { rows: sql.includes("FROM market.companies") && company ? [company] : [] };
  } } as unknown as Db;
  return { db, calls };
}

test("buyer catalogue selection requires active buyer membership before transaction-local context", async () => {
  const company = { id: buyerId, kind: "buyer", status: "active", member_role: "member" };
  const { db, calls } = fakeDb(company);
  assert.equal(await buyerCatalogueCompany(db, actor, buyerId), company);
  assert.equal(calls.length, 2);
  assert.match(calls[1].sql, /set_config\('request.buyer_company_id', \$1, true\)/);
  assert.deepEqual(calls[1].args, [buyerId]);
});

test("anonymous, nonmember, supplier, suspended and admin-without-membership selections fail closed", async () => {
  const cases = [
    { actor: null, company: undefined, code: "LOGIN_REQUIRED" },
    { actor, company: undefined, code: "NOT_FOUND" },
    { actor, company: { kind: "supplier", status: "active", member_role: "owner" }, code: "BUYER_REQUIRED" },
    { actor, company: { kind: "buyer", status: "suspended", member_role: "owner" }, code: "COMPANY_SUSPENDED" },
    { actor: { ...actor, isAdmin: true }, company: { kind: "buyer", status: "active", member_role: null }, code: "NOT_FOUND" },
  ];
  for (const entry of cases) {
    const { db, calls } = fakeDb(entry.company);
    await assert.rejects(buyerCatalogueCompany(db, entry.actor, buyerId), { code: entry.code });
    assert.equal(calls.some(call => call.sql.includes("set_config")), false);
  }
});

test("each pooled transaction clears buyer scope before user work", async () => {
  const calls: string[] = [];
  const db = {
    query: async (sql: string) => { calls.push(sql); return { rows: [] }; },
    release: () => { calls.push("release"); },
  };
  const pool = { connect: async () => db } as unknown as Parameters<typeof transaction>[0];
  await transaction(pool, actor.id, async () => { calls.push("work"); });
  assert.deepEqual(calls, [
    "BEGIN",
    "SELECT set_config('request.jwt.claims', $1, true)",
    "SELECT set_config('request.buyer_company_id', '', true)",
    "work", "COMMIT", "release",
  ]);
});

test("catalogue list/detail, price preview and file downloads reject an unowned selected buyer before asset reads", async () => {
  const routes = [
    ...catalogueRoutes.filter(route => route.method === "GET" && ["/products", "/products/:productId"].includes(route.path)),
    pricingRoutes.find(route => route.path === "/pricing/preview")!,
    fileRoutes.find(route => route.path === "/files/:fileId/download")!,
  ];
  assert.equal(routes.length, 4);
  for (const route of routes) {
    const { db, calls } = fakeDb();
    const ctx = {
      actor, db, query: { buyer_company_id: buyerId }, params: { productId: buyerId, fileId: buyerId },
      body: async () => ({ buyer_company_id: buyerId, product_id: buyerId, quantity: "100", configuration: {} }),
    } as unknown as Context;
    await assert.rejects(route.handler(ctx), { code: "NOT_FOUND" });
    assert.equal(calls.length, 1, route.path);
    assert.match(calls[0].sql, /FROM market.companies/, route.path);
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { transaction } from "../src/server/database.ts";

test("both database APIs are pinned to the database region", () => {
  for (const route of ["browser", "v1"]) {
    assert.match(readFileSync(`src/app/api/${route}/[...path]/route.ts`, "utf8"), /preferredRegion = "bom1"/);
  }
});

test("internal transactions set isolated claims and clear buyer scope in one round trip", async () => {
  const calls: { sql: string; values?: unknown[] }[] = [];
  const db = { query: async (sql: string, values?: unknown[]) => { calls.push({ sql, values }); }, release() {} };
  const pool = { connect: async () => db } as unknown as Parameters<typeof transaction>[0];
  await transaction(pool, null, async () => {}, true);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].sql, "BEGIN");
  assert.match(calls[1].sql, /request\.buyer_company_id', '', true/);
  assert.deepEqual(JSON.parse(calls[1].values![0] as string), { internal: "jobs" });
  assert.equal(calls[2].sql, "COMMIT");
});

test("navigation keeps content mounted, and entry loading keeps the brand in its header", () => {
  const text = readFileSync("src/components/workspace/workspace.tsx", "utf8");
  assert.doesNotMatch(text, /pending \? <Loading/);
  assert.match(text, /workspace-entry-header"><Brand/);
  assert.match(text, /const profile = session.profile/);
  assert.doesNotMatch(text, /api<Profile>\("\/me"/);
});

test("ordinary browser reads avoid session write locks; refresh still rechecks under lock", () => {
  const text = readFileSync("src/server/browser/handler.ts", "utf8");
  const read = text.indexOf("const existing = await service");
  const fastReturn = text.indexOf("if (!expiresSoon(existing)) return existing");
  const lockedRead = text.indexOf("FOR UPDATE", fastReturn);
  assert.ok(read > 0 && fastReturn > read && lockedRead > fastReturn);
  assert.match(text.slice(read, fastReturn), /expires_at>now\(\)/);
  assert.match(text.slice(lockedRead), /if \(expiresSoon\(tokens\)\)/);
});

test("homepage dependent sections stay loading until categories finish, without false unavailable flashes", () => {
  const text = readFileSync("src/components/home/homepage.tsx", "utf8");
  assert.equal((text.match(/loading: categoriesLoading \|\| read.loading/g) ?? []).length, 3);
  assert.equal((text.match(/categoriesLoading=\{categoryRead.loading\}/g) ?? []).length, 3);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createBrowserHandler } from "../src/server/browser/handler.ts";
import { readConfig, type Config } from "../src/server/config.ts";
import { assertBrowserOrigin, openTokens, readSessionCookie, safeReturnPath, sealTokens, sessionCookie, sessionHash } from "../src/server/browser/security.ts";
import { access, ownerDb } from "./helpers.ts";

test("browser origin, cookie, redirect and authenticated encryption boundaries", () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
  const value = { access_token: "private-access", refresh_token: "private-refresh" };
  const encrypted = sealTokens(value);
  assert.ok(!encrypted.includes("private"));
  assert.deepEqual(openTokens(encrypted), value);
  const tampered = Buffer.from(encrypted, "base64url"); tampered[20] ^= 1;
  assert.throws(() => openTokens(tampered.toString("base64url")));
  const token = randomBytes(32).toString("base64url");
  const request = new Request("https://pt.invalid/api/browser/me", { headers: { cookie: `__Host-pt-session=${token}` } });
  assert.equal(readSessionCookie(request), token);
  assert.match(sessionCookie(request, token), /HttpOnly; SameSite=Lax.*; Secure/);
  assert.equal(readSessionCookie(new Request(request, { headers: { cookie: `__Host-pt-session=${token}; __Host-pt-session=${token}` } })), null);
  assert.throws(() => assertBrowserOrigin(new Request("https://pt.invalid/api/browser/me")));
  assert.throws(() => assertBrowserOrigin(new Request("https://pt.invalid/api/browser/me", { headers: { origin: "https://evil.invalid", "x-pt-browser": "1" } })));
  assert.doesNotThrow(() => assertBrowserOrigin(new Request("https://pt.invalid/api/browser/me", { headers: { origin: "https://pt.invalid", "x-pt-browser": "1" } })));
  for (const path of ["//evil.invalid", "/\\evil.invalid", "/api/browser/me", "/login", "https://evil.invalid", "/\nunsafe"]) assert.equal(safeReturnPath(path), "/workspaces");
  assert.equal(safeReturnPath("/workspaces/account"), "/workspaces/account");
});

test("logout revokes expired or suspended sessions without refreshing and retains origin protection", async () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
  const app = createBrowserHandler(readConfig());
  const db = ownerDb(); await db.connect();
  const token = randomBytes(32).toString("base64url");
  const call = (method: string, origin = "http://localhost") => app.handle(new Request("http://localhost/api/browser/auth/logout",
    { method, headers: { origin, "x-pt-browser": "1", cookie: `pt-session=${token}` } }));
  try {
    await db.query(`INSERT INTO market_private.browser_sessions(token_hash,user_id,encrypted_tokens,expires_at)
      VALUES($1,$2,$3,now()-interval '1 day')`, [sessionHash(token), access.ids.buyer,
      sealTokens({ access_token: access.tokens.buyer, refresh_token: "expired", expires_at: 1 })]);
    assert.equal((await call("GET")).status, 404);
    assert.equal((await call("POST", "http://evil.invalid")).status, 403);
    assert.equal((await db.query("SELECT 1 FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)])).rowCount, 1);
    await db.query("UPDATE market.profiles SET status='suspended' WHERE id=$1", [access.ids.buyer]);
    const result = await call("POST");
    assert.equal(result.status, 200);
    assert.match(result.headers.get("set-cookie")!, /Max-Age=0/);
    assert.equal((await db.query("SELECT 1 FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)])).rowCount, 0);
    assert.equal((await call("POST")).status, 200);
  } finally {
    await db.query("UPDATE market.profiles SET status='active' WHERE id=$1", [access.ids.buyer]);
    await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)]);
    await db.end(); await app.close();
  }
});

test("public discovery clears definitively expired cookies but preserves valid role gates and configuration outages", async () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
  const key = process.env.SESSION_ENCRYPTION_KEY;
  const app = createBrowserHandler(readConfig());
  const db = ownerDb(); await db.connect();
  const token = randomBytes(32).toString("base64url");
  const dualMembership = randomUUID();
  const call = (path = "/categories") => app.handle(new Request("http://localhost/api/browser" + path,
    { headers: { cookie: `pt-session=${token}` } }));
  const put = async (expires: string, accessToken = access.tokens.buyer) => {
    await db.query(`INSERT INTO market_private.browser_sessions(token_hash,user_id,encrypted_tokens,expires_at)
      VALUES($1,$2,$3,$4) ON CONFLICT(token_hash) DO UPDATE SET encrypted_tokens=$3,expires_at=$4`,
    [sessionHash(token), access.ids.buyer, sealTokens({ access_token: accessToken, refresh_token: "local", expires_at: Date.now() / 1000 + 600 }), expires]);
  };
  try {
    await put(new Date(Date.now() - 1000).toISOString());
    const expired = await call();
    assert.equal(expired.status, 200);
    assert.match(expired.headers.get("set-cookie")!, /Max-Age=0/);
    await put(new Date(Date.now() + 600000).toISOString());
    const valid = await call();
    assert.equal(valid.status, 200);
    assert.equal(valid.headers.get("set-cookie"), null);
    await db.query("INSERT INTO market.memberships(id,company_id,user_id,role) VALUES($1,$2,$3,'member')",
      [dualMembership, access.companies.supplier, access.ids.buyer]);
    const dualRole = await call("/products");
    assert.equal(dualRole.status, 200);
    assert.equal(dualRole.headers.get("set-cookie"), null);
    assert.equal((await db.query("SELECT 1 FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)])).rowCount, 1);
    const denied = await call(`/products?buyer_company_id=${access.companies.otherBuyer}`);
    assert.equal(denied.status, 404);
    assert.equal(denied.headers.get("set-cookie"), null);
    delete process.env.SESSION_ENCRYPTION_KEY;
    const unavailable = await call();
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get("set-cookie"), null);
    process.env.SESSION_ENCRYPTION_KEY = key;
    await put(new Date(Date.now() + 600000).toISOString(), "x".repeat(40));
    const invalid = await call();
    assert.equal(invalid.status, 200);
    assert.match(invalid.headers.get("set-cookie")!, /Max-Age=0/);
  } finally {
    process.env.SESSION_ENCRYPTION_KEY = key;
    await db.query("DELETE FROM market.memberships WHERE id=$1", [dualMembership]);
    await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)]);
    await db.end(); await app.close();
  }
});

test("refresh provider outages preserve cookies and logout clears local state despite provider failure", async () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
  const config: Config = { ...readConfig(), supabase: { url: "https://auth.invalid", publishableKey: "test", secretKey: "test",
    filesBucket: "test", documentsBucket: "test" } };
  const app = createBrowserHandler(config);
  const db = ownerDb(); await db.connect();
  const token = randomBytes(32).toString("base64url");
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json({ error_code: "unavailable" }, { status: 503 }); };
  try {
    await db.query(`INSERT INTO market_private.browser_sessions(token_hash,user_id,encrypted_tokens,expires_at)
      VALUES($1,$2,$3,now()+interval '1 day')`, [sessionHash(token), access.ids.buyer,
      sealTokens({ access_token: access.tokens.buyer, refresh_token: "expired", expires_at: 1 })]);
    const result = await app.handle(new Request("http://localhost/api/browser/categories", { headers: { cookie: `pt-session=${token}` } }));
    assert.equal(result.status, 503);
    assert.equal(result.headers.get("set-cookie"), null);
    assert.equal(calls, 1);
    assert.equal((await db.query("SELECT 1 FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)])).rowCount, 1);
    // Switch only provider behavior after creating local-test DB pools (hosted pools require TLS).
    config.authMode = "supabase";
    const logout = await app.handle(new Request("http://localhost/api/browser/auth/logout", {
      method: "POST", headers: { cookie: `pt-session=${token}`, origin: "http://localhost", "x-pt-browser": "1" },
    }));
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie")!, /Max-Age=0/);
    assert.equal((await logout.json()).data.provider_revoked, false);
    assert.equal(calls, 2, "one refresh attempt and one revoke attempt, no retries");
    assert.equal((await db.query("SELECT 1 FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)])).rowCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(token)]);
    await db.end(); await app.close();
  }
});

test("opaque browser sessions preserve API role guards, encrypt tokens and reject cross-site writes", async () => {
  process.env.SESSION_ENCRYPTION_KEY = randomBytes(32).toString("base64url");
  const config = readConfig();
  assert.equal(config.environment, "test");
  const app = createBrowserHandler(config);
  const db = ownerDb(); await db.connect();
  let cookie = "";
  async function call(method: string, path: string, body?: unknown, origin = "http://localhost") {
    return app.handle(new Request("http://localhost/api/browser" + path, { method, headers: {
      origin, "x-pt-browser": "1", ...(cookie ? { cookie } : {}), "content-type": "application/json",
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  }
  try {
    assert.equal((await call("GET", "/me")).status, 401);
    assert.equal((await call("POST", "/session", { access_token: access.tokens.buyer, refresh_token: "local-test-only", expires_at: Date.now() / 1000 + 600 }, "http://evil.invalid")).status, 403);
    const established = await call("POST", "/session", { access_token: access.tokens.buyer, refresh_token: "local-test-only", expires_at: Date.now() / 1000 + 600 });
    assert.equal(established.status, 200);
    cookie = established.headers.get("set-cookie")!.split(";")[0];
    const reply = await established.text();
    assert.ok(!reply.includes(access.tokens.buyer));
    const stored = (await db.query("SELECT encrypted_tokens FROM market_private.browser_sessions WHERE user_id=$1", [access.ids.buyer])).rows;
    assert.ok(stored.length > 0);
    assert.ok(stored.every(row => !row.encrypted_tokens.includes(access.tokens.buyer)));
    assert.equal((await call("GET", "/me")).status, 200);
    assert.equal((await call("GET", "/admin/verifications")).status, 403);
    assert.equal((await call("POST", "/internal/jobs/run")).status, 404);
    assert.equal((await call("PATCH", "/me", { display_name: "Blocked" }, "http://evil.invalid")).status, 403);
    assert.equal((await call("GET", `/companies/${access.companies.supplier}/addresses`)).status, 404);
    assert.equal((await call("GET", `/companies/${access.companies.buyer}/addresses`)).status, 200);
    const bad = await call("POST", "/session", { access_token: "x".repeat(40), refresh_token: "not-real" });
    assert.equal(bad.status, 401);
  } finally {
    await db.query("DELETE FROM market_private.browser_sessions WHERE user_id=$1", [access.ids.buyer]); await db.end(); await app.close();
  }
});

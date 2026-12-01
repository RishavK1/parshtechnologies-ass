import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createBrowserHandler } from "../src/server/browser/handler.ts";
import { readConfig } from "../src/server/config.ts";
import { assertBrowserOrigin, openTokens, readSessionCookie, safeReturnPath, sealTokens, sessionCookie } from "../src/server/browser/security.ts";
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

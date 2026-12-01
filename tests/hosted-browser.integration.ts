import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createBrowserHandler } from "../src/server/browser/handler.ts";
import { createPool, transaction } from "../src/server/database.ts";
import { readConfig } from "../src/server/config.ts";
import { openTokens, sealTokens, sessionHash } from "../src/server/browser/security.ts";

test("hosted browser sessions rotate durably across concurrent requests and logout revokes access, twice", { timeout: 120000 }, async () => {
  const config = readConfig();
  assert.equal(config.authMode, "supabase");
  const fixture = JSON.parse(await readFile(".local/hosted-access.json", "utf8")).actors.buyer;
  const app = createBrowserHandler(config), pool = createPool(config);
  let cookie = "";
  async function call(method: string, path: string, body?: unknown) {
    return app.handle(new Request("http://localhost/api/browser" + path, { method, headers: {
      origin: "http://localhost", "x-pt-browser": "1", cookie, "content-type": "application/json",
    }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }));
  }
  try {
    for (let round = 0; round < 2; round++) {
      cookie = "";
      const login = await call("POST", "/auth/login", { email: fixture.email, password: fixture.password });
      assert.equal(login.status, 200);
      cookie = login.headers.get("set-cookie")!.split(";")[0];
      assert.deepEqual((await login.json()).data, { signed_in: true });
      const hash = sessionHash(cookie.slice(cookie.indexOf("=") + 1));
      assert.equal((await pool.query("SELECT count(*)::int AS count FROM market_private.browser_sessions")).rows[0].count, 0, "Runtime without service claims cannot read session rows");
      await transaction(pool, null, async db => {
        await db.query("SELECT set_config('request.jwt.claims',$1,true)", [JSON.stringify({ internal: "jobs" })]);
        const row = (await db.query("SELECT encrypted_tokens FROM market_private.browser_sessions WHERE token_hash=$1", [hash])).rows[0];
        const tokens = openTokens(row.encrypted_tokens) as { expires_at?: number };
        tokens.expires_at = 1;
        await db.query("UPDATE market_private.browser_sessions SET encrypted_tokens=$2 WHERE token_hash=$1", [hash, sealTokens(tokens)]);
      });
      const requests = await Promise.all([call("GET", "/me"), call("GET", "/me")]);
      for (const response of requests) {
        assert.equal(response.status, 200);
        assert.equal((await response.json()).data.id, fixture.id);
      }
      assert.equal((await call("POST", "/auth/logout")).status, 200);
      assert.equal((await call("GET", "/me")).status, 401);
    }
  } finally { await app.close(); await pool.end(); }
});

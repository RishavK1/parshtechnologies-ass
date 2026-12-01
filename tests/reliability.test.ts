import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";
import { request, testApp } from "./helpers.ts";

test("local rate limiter bounds repeated calls and returns Retry-After", async () => {
  const app = createApp({ ...readConfig(), environment: "development" });
  try {
    for (let i = 0; i < 300; i++) assert.equal((await request(app, "GET", "/me")).status, 401);
    const response = await app.handle(new Request("http://localhost/api/v1/me"));
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "60");
  } finally { await app.close(); }
});
test("malformed URL encoding and excessive query bounds are client errors", async () => {
  const app = testApp();
  try {
    assert.equal((await request(app, "GET", "/products/%E0%A4%A")).status, 400);
    assert.equal((await request(app, "GET", "/products?page=0")).status, 422);
    assert.equal((await request(app, "GET", "/products?limit=-1")).status, 422);
  } finally { await app.close(); }
});
test("database connection failure returns a safe service-unavailable error", async () => {
  const original = readConfig();
  const url = new URL(original.databaseUrl);
  url.port = "1";
  const app = createApp({ ...original, databaseUrl: url.toString() });
  try {
    const response = await request(app, "GET", "/ready");
    assert.equal(response.status, 503);
    assert.equal(response.error.code, "DATABASE_UNAVAILABLE");
    assert.equal(JSON.stringify(response).includes(url.password), false);
  } finally { await app.close(); }
});

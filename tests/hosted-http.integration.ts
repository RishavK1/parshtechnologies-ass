import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { readFile } from "node:fs/promises";

test("production Next.js HTTP server uses real Supabase sessions and private APIs", { timeout: 45000 }, async () => {
  assert.equal(process.env.AUTH_MODE, "supabase");
  const fixture = JSON.parse(await readFile(".local/hosted-access.json", "utf8"));
  assert.equal(process.env.SUPABASE_URL, `https://${fixture.project}.supabase.co`);
  const temporary = createServer();
  temporary.listen(0, "127.0.0.1");
  await once(temporary, "listening");
  const port = (temporary.address() as { port: number }).port;
  await new Promise<void>(resolve => temporary.close(() => resolve()));
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: { ...process.env, NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Production HTTP server did not start.")), 20000);
      const data = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-5000);
        if (output.includes("Ready in")) { clearTimeout(timeout); resolve(); }
      };
      child.stdout.on("data", data);
      child.stderr.on("data", data);
      child.once("error", error => { clearTimeout(timeout); reject(error); });
      child.once("exit", code => { clearTimeout(timeout); reject(new Error(`Production server exited (${code}).`)); });
    });
    const base = `http://127.0.0.1:${port}/api/v1`;
    const ready = await fetch(`${base}/ready`);
    assert.equal(ready.status, 200);
    assert.equal((await ready.json()).data.authentication, "supabase");
    const categories = await fetch(`${base}/categories`);
    assert.equal(categories.status, 200);
    assert.equal(categories.headers.get("cache-control"), "no-store");
    const actor = fixture.actors.buyer;
    const login = await fetch(`${base}/auth/login`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: actor.email, password: actor.password }),
    });
    assert.equal(login.status, 200);
    const { data } = await login.json();
    const headers = { authorization: `Bearer ${data.session.access_token}` };
    const profile = await fetch(`${base}/me`, { headers });
    assert.equal(profile.status, 200);
    assert.equal((await profile.json()).data.id, actor.id);
    assert.equal((await fetch(`${base}/admin/users`, { headers })).status, 403);
    const signout = await fetch(`${base}/auth/logout`, { method: "POST", headers });
    assert.equal(signout.status, 200);
    assert.equal((await fetch(`${base}/me`, { headers })).status, 401);
    assert.equal((await fetch(`${base}/me`)).status, 401);
  } finally {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
});

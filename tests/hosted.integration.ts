import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID, randomBytes } from "node:crypto";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";
import { createPool, transaction } from "../src/server/database.ts";
import { fileStorage } from "../src/server/files/storage.ts";

type Session = { access_token: string; refresh_token: string };
type Fixture = { email: string; password: string; id: string; companyId?: string };

// Explicit opt-in suite: never runs as part of the isolated local database tests.
test("hosted Supabase identity, tenant isolation, storage and document integration", { timeout: 180000 }, async t => {
  const access = JSON.parse(await readFile(".local/hosted-access.json", "utf8")) as {
    project: string; actors: Record<string, Fixture>;
  };
  const config = readConfig();
  assert.equal(config.authMode, "supabase");
  assert.equal(config.supabase?.url, `https://${access.project}.supabase.co`);
  assert.equal(config.environment, "production");
  const app = createApp(config);
  const pool = createPool(config);
  const sessions: Record<string, Session> = {};
  const companies: Record<string, string> = {};
  const bytes = Buffer.from("%PDF-1.4\n% Assignment verification fixture\n%%EOF\n");
  let verificationFile = "";
  let uploadedFile = "";
  let productId = "";
  let checkoutId = "";
  const unique = randomUUID().slice(0, 8);
  async function call(method: string, path: string, actor?: string, body?: unknown, extra: Record<string, string> = {}) {
    const response = await app.handle(new Request(`http://localhost/api/v1${path}`, {
      method, headers: {
        ...(actor ? { authorization: `Bearer ${sessions[actor].access_token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
        "idempotency-key": randomUUID(), ...extra,
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    const payload = await response.json();
    return { status: response.status, data: payload.data, error: payload.error };
  }
  async function upload(actor: string, purpose = "verification") {
    const intent = await call("POST", "/files/uploads", actor, {
      company_id: companies[actor], filename: `verification-${unique}.pdf`, purpose,
      mime_type: "application/pdf", size: bytes.length,
    });
    assert.equal(intent.status, 200, JSON.stringify(intent));
    assert.equal(intent.data.storage, "supabase-private");
    const id = intent.data.id;
    const response = await app.handle(new Request(`http://localhost/api/v1/files/${id}/content`, {
      method: "PUT", headers: { authorization: `Bearer ${sessions[actor].access_token}`, "content-type": "application/pdf" },
      body: bytes,
    }));
    assert.equal(response.status, 200, await response.text());
    assert.equal((await call("POST", `/files/${id}/confirm`, actor)).status, 200);
    return id;
  }
  try {
    await t.test("public API and restricted TLS database connection", async () => {
      assert.equal((await call("GET", "/ready")).status, 200);
      const categories = await call("GET", "/categories");
      assert.equal(categories.status, 200);
      assert.equal(categories.data.length, 6);
      const result = await pool.query("SELECT current_user,(SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS bypass");
      assert.equal(result.rows[0].current_user, "pt_market_app");
      assert.equal(result.rows[0].bypass, false);
    });
    await t.test("five real Auth logins and trigger-created profiles", async () => {
      for (const [label, actor] of Object.entries(access.actors)) {
        const login = await call("POST", "/auth/login", undefined, { email: actor.email, password: actor.password });
        assert.equal(login.status, 200, JSON.stringify(login.error));
        assert.equal(login.data.user.id, actor.id);
        assert.equal(login.data.user.email_verified, true);
        sessions[label] = login.data.session;
        const profile = await call("GET", "/me", label);
        assert.equal(profile.status, 200, JSON.stringify(profile));
        assert.equal(profile.data.id, actor.id);
        assert.equal(profile.data.is_admin, label === "admin");
      }
    });
    await t.test("real email-token verification and password recovery work without fabricating sessions", async () => {
      const email = `auth-smoke-${unique}@pt-market.example`;
      const original = randomBytes(24).toString("base64url");
      async function link(type: "signup" | "recovery") {
        const response = await fetch(`${config.supabase!.url}/auth/v1/admin/generate_link`, {
          method: "POST", headers: { apikey: config.supabase!.secretKey, "content-type": "application/json" },
          body: JSON.stringify({ type, email, ...(type === "signup" ? { password: original } : {}) }),
          signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.status, 200);
        return (await response.json()).hashed_token;
      }
      const signupHash = await link("signup");
      const verified = await call("POST", "/auth/verify", undefined, { token_hash: signupHash, type: "signup" });
      assert.equal(verified.status, 200, JSON.stringify(verified.error));
      assert.equal(verified.data.user.email_verified, true);
      sessions.emailSmoke = verified.data.session;
      assert.equal((await call("GET", "/me", "emailSmoke")).status, 200);
      const recoveryHash = await link("recovery");
      const recovered = await call("POST", "/auth/verify", undefined, { token_hash: recoveryHash, type: "recovery" });
      assert.equal(recovered.status, 200, JSON.stringify(recovered.error));
      sessions.emailSmoke = recovered.data.session;
      const password = randomBytes(24).toString("base64url");
      assert.equal((await call("PUT", "/auth/password", "emailSmoke", { password })).status, 200);
      assert.equal((await call("POST", "/auth/login", undefined, { email, password })).status, 200);
      assert.notEqual((await call("POST", "/auth/login", undefined, { email, password: original })).status, 200);
      // The actual inbox-delivery leg deliberately awaits the email-provider phase.
    });
    await t.test("wrong credentials, forged JWT and cross-origin mutation are rejected", async () => {
      assert.equal((await call("POST", "/auth/login", undefined,
        { email: access.actors.buyer.email, password: "incorrect-password" })).status, 400);
      const parts = sessions.buyer.access_token.split(".");
      const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
      claims.sub = access.actors.admin.id;
      parts[1] = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const forged = await app.handle(new Request("http://localhost/api/v1/me", { headers: { authorization: `Bearer ${parts.join(".")}` } }));
      assert.equal(forged.status, 401);
      assert.equal((await call("POST", "/auth/login", undefined, { email: access.actors.buyer.email, password: access.actors.buyer.password },
        { origin: "https://attacker.example" })).status, 403);
      assert.equal((await call("GET", "/admin/users", "buyer")).status, 403);
    });
    await t.test("real sessions register buyer/supplier companies without privilege escalation", async () => {
      for (const actor of ["buyer", "supplier", "otherBuyer", "otherSupplier"]) {
        const kind = actor.toLowerCase().includes("supplier") ? "supplier" : "buyer";
        const company = await call("POST", "/companies", actor, {
          kind, name: `${actor === "supplier" ? "Parsh Industrial Supply" : actor === "buyer" ? "Metro Trade Buyers" : actor} ${unique}`,
        });
        assert.equal(company.status, 200, JSON.stringify(company));
        companies[actor] = company.data.id;
        access.actors[actor].companyId ??= company.data.id;
        await writeFile(".local/hosted-access.json", JSON.stringify(access, null, 2), { mode: 0o600 });
        assert.equal(company.data.verification_status, "unverified");
      }
      assert.equal((await call("GET", `/companies/${companies.buyer}`, "otherBuyer")).status, 404);
      assert.equal((await call("PATCH", `/companies/${companies.buyer}`, "buyer", { verification_status: "approved" })).status, 422);
    });
    await t.test("revoked company membership takes effect without issuing a new JWT", async () => {
      const member = await call("POST", `/companies/${companies.buyer}/members`, "buyer", {
        user_id: access.actors.otherBuyer.id, role: "member",
      });
      assert.equal(member.status, 200, JSON.stringify(member));
      assert.equal((await call("GET", `/companies/${companies.buyer}`, "otherBuyer")).status, 200);
      assert.equal((await call("DELETE", `/companies/${companies.buyer}/members/${member.data.id}`, "buyer")).status, 200);
      assert.equal((await call("GET", `/companies/${companies.buyer}`, "otherBuyer")).status, 404);
      const otherSession = JSON.parse(Buffer.from(sessions.supplier.access_token.split(".")[1], "base64url").toString()).session_id;
      const session = await transaction(pool, access.actors.buyer.id,
        db => db.query("SELECT market_private.active_auth_session($1) AS active", [otherSession]));
      assert.equal(session.rows[0].active, false);
    });
    await t.test("cloud upload, checksum confirmation and authorised download", async () => {
      verificationFile = await upload("buyer");
      uploadedFile = await upload("supplier");
      const response = await app.handle(new Request(`http://localhost/api/v1/files/${verificationFile}/download`, {
        headers: { authorization: `Bearer ${sessions.buyer.access_token}` },
      }));
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      const files = fileStorage(config);
      await files.put(verificationFile, bytes, "application/pdf");
      await assert.rejects(files.put(verificationFile, Buffer.from("%PDF-different"), "application/pdf"), { code: "UPLOAD_CONFLICT" });
    });
    await t.test("private files deny other companies and direct public/Auth storage access", async () => {
      assert.equal((await call("GET", `/files/${verificationFile}/download`, "otherBuyer")).status, 404);
      assert.equal((await call("POST", `/files/${verificationFile}/confirm`, "otherBuyer")).status, 404);
      for (const authorization of [undefined, `Bearer ${sessions.buyer.access_token}`]) {
        const response = await fetch(`${config.supabase!.url}/storage/v1/object/authenticated/${config.supabase!.filesBucket}/${verificationFile}.bin`, {
          headers: { apikey: config.supabase!.publishableKey, ...(authorization ? { authorization } : {}) },
          signal: AbortSignal.timeout(15000),
        });
        assert.equal(response.ok, false);
      }
    });
    await t.test("deleted cloud uploads are denied immediately and physically cleaned by the worker", async () => {
      const disposable = await upload("supplier", "rfq");
      assert.equal((await call("DELETE", `/files/${disposable}`, "supplier")).status, 200);
      assert.equal((await call("GET", `/files/${disposable}/download`, "supplier")).status, 404);
      const worker = await call("POST", "/internal/jobs/run", undefined, { limit: 25 }, { "x-worker-secret": config.workerSecret! });
      assert.equal(worker.status, 200, JSON.stringify(worker));
      await assert.rejects(fileStorage(config).get(disposable), { code: "FILE_UNAVAILABLE" });
    });
    await t.test("actual buyer and supplier verification is reviewed through admin APIs", async () => {
      for (const [actor, file] of [["buyer", verificationFile], ["supplier", uploadedFile]]) {
        const submission = await call("POST", `/companies/${companies[actor]}/verifications`, actor, { file_ids: [file] });
        assert.equal(submission.status, 200, JSON.stringify(submission));
        const decision = await call("POST", `/admin/verifications/${submission.data.id}/decision`, "admin", {
          decision: "approved", note: "Assignment evaluator fixture verification.",
        });
        assert.equal(decision.status, 200, JSON.stringify(decision));
      }
    });
    await t.test("supplier publishes a configured product, tiers and stock on hosted RLS", async () => {
      const category = (await call("GET", "/categories")).data.find((c: { slug: string }) => c.slug === "packaging");
      const detail = await call("GET", `/categories/${category.id}`);
      const product = await call("POST", "/supplier/products", "supplier", {
        supplier_id: companies.supplier, category_id: category.id, schema_id: detail.data.schema.id,
        sku: `HOSTED-${unique}`, name: "Wholesale Kraft Shipping Boxes", description: "Recyclable wholesale packaging with volume pricing.",
        tax_bps: 1800, inventory_mode: "product", allowed_options: { material: ["kraft"], size: ["small", "large"] },
      });
      assert.equal(product.status, 200, JSON.stringify(product));
      productId = product.data.id;
      assert.equal((await call("PUT", `/supplier/products/${productId}/tiers`, "supplier", {
        tiers: [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "500", unit_price: "9" }],
      })).status, 200);
      assert.equal((await call("POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", {
        delta: "10000", reason: "Hosted integration fixture stock", request_key: `hosted_stock_${unique}`,
      })).status, 200);
      assert.equal((await call("POST", `/supplier/products/${productId}/publish`, "supplier")).status, 200);
      assert.equal((await call("PATCH", `/supplier/products/${productId}`, "otherSupplier", { name: "Hijacked" })).status, 404);
    });
    await t.test("real buyer quotation/acceptance/checkout uses the hosted database", async () => {
      const address = await call("POST", `/companies/${companies.buyer}/addresses`, "buyer", {
        label: "Warehouse", line1: "42 Trade Centre", city: "Mumbai", region: "Maharashtra", postal_code: "400001",
      });
      assert.equal(address.status, 200, JSON.stringify(address));
      const quotation = await call("POST", "/direct-quotations", "buyer", {
        buyer_id: companies.buyer, items: [{ product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" } }],
      });
      assert.equal(quotation.status, 200, JSON.stringify(quotation));
      const acceptance = await call("POST", `/direct-quotations/${quotation.data.quotations[0].id}/accept`, "buyer");
      assert.equal(acceptance.status, 200, JSON.stringify(acceptance));
      const checkout = await call("POST", "/checkouts", "buyer", { acceptance_id: acceptance.data.id, address_id: address.data.id });
      assert.equal(checkout.status, 200, JSON.stringify(checkout));
      checkoutId = checkout.data.id;
      assert.equal((await call("GET", `/checkouts/${checkoutId}`, "otherBuyer")).status, 404);
    });
    await t.test("prepayment PDF is generated by the worker and stored privately in Supabase", async () => {
      const created = await call("POST", `/checkouts/${checkoutId}/proforma`, "buyer");
      assert.equal(created.status, 200, JSON.stringify(created));
      const before = await call("GET", `/documents/${created.data.id}/download`, "buyer");
      assert.equal(before.status, 409);
      const worker = await call("POST", "/internal/jobs/run", undefined, { limit: 25 }, { "x-worker-secret": config.workerSecret! });
      assert.equal(worker.status, 200, JSON.stringify(worker));
      const response = await app.handle(new Request(`http://localhost/api/v1/documents/${created.data.id}/download`, {
        headers: { authorization: `Bearer ${sessions.buyer.access_token}` },
      }));
      assert.equal(response.status, 200, await response.clone().text());
      assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
      assert.equal((await call("GET", `/documents/${created.data.id}/download`, "otherBuyer")).status, 404);
    });
    await t.test("suspension is enforced for a live, already-issued JWT", async () => {
      assert.equal((await call("PATCH", `/admin/users/${access.actors.otherBuyer.id}/status`, "admin", { status: "suspended" })).status, 200);
      try { assert.equal((await call("GET", "/me", "otherBuyer")).status, 403); }
      finally { assert.equal((await call("PATCH", `/admin/users/${access.actors.otherBuyer.id}/status`, "admin", { status: "active" })).status, 200); }
    });
    await t.test("RLS identity resets across pooled transactions and raw cross-tenant queries", async () => {
      const own = await transaction(pool, access.actors.buyer.id, db => db.query("SELECT id FROM market.companies"));
      assert.ok(own.rows.some(row => row.id === companies.buyer));
      assert.equal(own.rows.some(row => row.id === companies.otherBuyer), false);
      const anonymous = await transaction(pool, null, db => db.query("SELECT id FROM market.companies"));
      assert.equal(anonymous.rows.length, 0);
      await assert.rejects(pool.query("INSERT INTO market.admin_users(user_id) VALUES($1)", [access.actors.otherBuyer.id]), { code: "42501" });
    });
    await t.test("refresh rotates a real session and logout immediately rejects its old access token", async () => {
      const refreshed = await call("POST", "/auth/refresh", undefined, { refresh_token: sessions.buyer.refresh_token });
      assert.equal(refreshed.status, 200, JSON.stringify(refreshed.error));
      sessions.buyer = refreshed.data.session;
      assert.equal((await call("GET", "/me", "buyer")).status, 200);
      assert.equal((await call("POST", "/auth/logout", "buyer")).status, 200);
      assert.equal((await call("GET", "/me", "buyer")).status, 401);
      const revoked = await call("POST", "/auth/refresh", undefined, { refresh_token: sessions.buyer.refresh_token });
      assert.notEqual(revoked.status, 200);
    });
    for (const [actor, companyId] of Object.entries(companies)) access.actors[actor].companyId ??= companyId;
    await writeFile(".local/hosted-access.json", JSON.stringify(access, null, 2), { mode: 0o600 });
  } finally {
    await Promise.allSettled(Object.keys(sessions).map(actor => call("POST", "/auth/logout", actor)));
    await app.close();
    await pool.end();
  }
});

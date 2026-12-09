import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Config } from "../src/server/config.ts";
import type { Context } from "../src/server/http/router.ts";
import { readIdentity } from "../src/server/auth.ts";
import { authRequest, publicSession, supabaseIdentity } from "../src/server/supabase/auth.ts";
import { supabaseRequest } from "../src/server/supabase/client.ts";
import { cloudStorage } from "../src/server/supabase/storage.ts";
import { fileStorage } from "../src/server/files/storage.ts";
import { documentStorage } from "../src/server/documents/storage.ts";
import { authRoutes } from "../src/server/supabase/routes.ts";
import { parse } from "../src/server/shared/errors.ts";

const userId = randomUUID();
const config: Config = {
  environment: "test", authMode: "supabase", databaseUrl: "postgresql://unused:unused@localhost/test",
  storagePath: ".local/test-unused", localTokens: {},
  supabase: { url: "https://testproject.supabase.co", publishableKey: "public-test-key",
    secretKey: "private-test-key", filesBucket: "pt-market-files", documentsBucket: "pt-market-documents" },
};
const claims = () => ({
  sub: userId, session_id: randomUUID(), role: "authenticated", aud: "authenticated",
  iss: `${config.supabase!.url}/auth/v1`, exp: Math.floor(Date.now() / 1000) + 3600,
});
const token = (value: unknown) => `${Buffer.from('{"alg":"ES256"}').toString("base64url")}.${Buffer.from(JSON.stringify(value)).toString("base64url")}.${"a".repeat(64)}`;
const request = (value: unknown) => new Request("http://localhost/api/v1/me", { headers: { authorization: `Bearer ${token(value)}` } });
const verifiedUser = { id: userId, email: "test@example.com", email_confirmed_at: new Date().toISOString() };

async function mockFetch(handler: typeof fetch, work: () => Promise<void>) {
  const previous = globalThis.fetch;
  globalThis.fetch = handler;
  try { await work(); } finally { globalThis.fetch = previous; }
}

test("hosted identity requires server verification and returns only trusted identity/session", async () => {
  const value = claims();
  await mockFetch(async (url, options) => {
    assert.equal(url, `${config.supabase!.url}/auth/v1/user`);
    const headers = new Headers(options?.headers);
    assert.equal(headers.get("apikey"), "public-test-key");
    assert.equal(headers.get("authorization"), `Bearer ${token(value)}`);
    assert.equal(options?.redirect, "error");
    return Response.json(verifiedUser);
  }, async () => {
    assert.deepEqual(await supabaseIdentity(request(value), config), { id: userId, sessionId: value.session_id });
  });
});

for (const [label, patch] of [
  ["wrong issuer", { iss: "https://attacker.example/auth/v1" }],
  ["wrong audience", { aud: "service_role" }],
  ["expired", { exp: 1 }],
  ["not yet valid", { nbf: Date.now() / 1000 + 3600 }],
  ["wrong subject", { sub: randomUUID() }],
  ["privileged role", { role: "service_role" }],
  ["missing session", { session_id: null }],
] as const) {
  test(`hosted identity rejects ${label} even if a provider response looks valid`, async () => {
    await mockFetch(async () => Response.json(verifiedUser), async () => {
      await assert.rejects(supabaseIdentity(request({ ...claims(), ...patch }), config), { code: "INVALID_SESSION" });
    });
  });
}

test("hosted identity rejects unverified email and provider-rejected signatures", async () => {
  await mockFetch(async () => Response.json({ ...verifiedUser, email_confirmed_at: null }), async () => {
    await assert.rejects(supabaseIdentity(request(claims()), config), { code: "EMAIL_NOT_VERIFIED" });
  });
  await mockFetch(async () => Response.json({ message: "private details" }, { status: 401 }), async () => {
    await assert.rejects(supabaseIdentity(request(claims()), config), { code: "AUTH_REJECTED", status: 401 });
  });
});

test("anonymous requests do not contact Auth and malformed bearer tokens fail closed", async () => {
  await mockFetch(async () => { throw new Error("Must not contact Auth"); }, async () => {
    assert.equal(await readIdentity(new Request("http://localhost"), config), null);
    for (const authorization of ["Basic abc", "Bearer short", `Bearer ${"a".repeat(17000)}`]) {
      await assert.rejects(readIdentity(new Request("http://localhost", { headers: { authorization } }), config),
        { code: "INVALID_SESSION" });
    }
  });
});

test("provider failures are sanitised, bounded and never automatically retried", async () => {
  let calls = 0;
  await mockFetch(async () => { calls++; throw new Error("private server secret"); }, async () => {
    await assert.rejects(supabaseRequest(config, "/auth/v1/user"), { code: "SUPABASE_UNAVAILABLE" });
    assert.equal(calls, 1);
  });
  for (const [status, code] of [[429, "AUTH_RATE_LIMITED"], [503, "AUTH_UNAVAILABLE"], [400, "AUTH_REJECTED"]] as const) {
    await mockFetch(async () => Response.json({ message: "private server secret" }, { status }), async () => {
      await assert.rejects(authRequest(config, "/signup", {}), { code });
    });
  }
  await mockFetch(async () => new Response("not json"), async () => {
    await assert.rejects(authRequest(config, "/user"), { code: "AUTH_UNAVAILABLE" });
  });
});

test("session DTO never leaks Auth metadata, identities or provider tokens", () => {
  const result = publicSession({ user: { ...verifiedUser, app_metadata: { role: "admin" }, identities: ["private"] },
    access_token: "access", refresh_token: "refresh", provider_token: "secret", expires_in: 3600 });
  assert.deepEqual(Object.keys(result.user!).sort(), ["email", "email_verified", "id"]);
  assert.equal(JSON.stringify(result).includes("provider_token"), false);
  assert.equal(publicSession({ user: verifiedUser }).session, null);
});

test("private storage round-trips bytes using only a server key", async () => {
  let stored: Uint8Array | undefined;
  await mockFetch(async (url, options) => {
    assert.equal(new Headers(options?.headers).get("apikey"), "private-test-key");
    if (options?.method === "POST") {
      assert.equal(new Headers(options.headers).get("x-upsert"), "false");
      stored = options.body as Uint8Array;
      return Response.json({ Key: "stored" });
    }
    assert.ok(String(url).includes("/object/authenticated/"));
    return new Response(stored ? new Uint8Array(stored) : undefined);
  }, async () => {
    const files = fileStorage(config);
    const id = randomUUID();
    const bytes = Buffer.from("private test bytes");
    assert.equal((await files.put(id, bytes)).length, 64);
    assert.deepEqual(await files.get(id), bytes);
  });
});

test("duplicate private writes compare immutable bytes and reject conflicting content", async () => {
  await mockFetch(async (_url, options) => options?.method === "POST"
    ? Response.json({ error: "Duplicate", statusCode: "409" }, { status: 400 })
    : new Response("same"), async () => {
    const storage = cloudStorage(config, "pt-market-files");
    assert.equal((await storage.put("same.bin", Buffer.from("same"))).length, 64);
    await assert.rejects(storage.put("same.bin", Buffer.from("different")), { code: "UPLOAD_CONFLICT" });
  });
});

test("storage errors, unsafe paths and missing bytes fail without exposing private details", async () => {
  const storage = cloudStorage(config, "pt-market-files");
  await assert.rejects(storage.put("../escape", Buffer.from("x")), { code: "INVALID_OBJECT_KEY" });
  await assert.rejects(documentStorage(config).get("orders/../../private.pdf"), { code: "INVALID_OBJECT_KEY" });
  await assert.rejects(fileStorage(config).get("../escape"), { code: "INVALID_FILE_ID" });
  await mockFetch(async () => Response.json({ message: "private" }, { status: 404 }), async () => {
    await assert.rejects(storage.get("missing.bin"), { code: "FILE_UNAVAILABLE" });
  });
  await mockFetch(async () => Response.json({ message: "private" }, { status: 500 }), async () => {
    await assert.rejects(storage.put("failed.bin", Buffer.from("x")), { code: "STORAGE_UNAVAILABLE" });
    await assert.rejects(storage.remove("failed.bin"), { code: "STORAGE_UNAVAILABLE" });
  });
});

test("hosted PDF writes preserve private order-version paths and PDF content type", async () => {
  await mockFetch(async (url, options) => {
    assert.ok(String(url).includes("/pt-market-documents/orders/"));
    assert.equal(new Headers(options?.headers).get("content-type"), "application/pdf");
    return Response.json({});
  }, async () => {
    await documentStorage(config).put(`orders/${randomUUID()}/v1/invoice.pdf`, Buffer.from("%PDF-test"));
  });
});

test("signup/recovery redirects are server-controlled and user-supplied admin fields are rejected", async () => {
  const service = { ...config, supabase: { ...config.supabase!, redirectUrl: "https://app.example/auth/callback" } };
  const signup = authRoutes.find(r => r.path === "/auth/signup")!;
  function context(body: unknown): Context {
    return { config: service, body: async schema => parse(schema, body) } as Context;
  }
  await mockFetch(async (url, options) => {
    assert.ok(String(url).includes(encodeURIComponent(service.supabase.redirectUrl)));
    const body = JSON.parse(String(options?.body));
    assert.deepEqual(body.data, { display_name: "Buyer" });
    assert.equal(body.email, body.email.trim());
    return Response.json({ user: verifiedUser });
  }, async () => {
    assert.equal((await signup.handler(context({ email: "  buyer@parshtechnologies.com  ", password: "strong-password-123", display_name: "Buyer" })) as { verification_required: boolean }).verification_required, true);
    assert.equal((await signup.handler(context({ email: "priya.sharma@gmail.com", password: "strong-password-123", display_name: "Buyer" })) as { verification_required: boolean }).verification_required, true);
    await assert.rejects(signup.handler(context({ email: "buyer@parshtechnologies.com", password: "strong-password-123", display_name: "Buyer", role: "admin" })), { code: "VALIDATION_ERROR" });
    await assert.rejects(signup.handler(context({ email: "buyer@parshtechnologies.com", password: "weak", display_name: "Buyer" })), { code: "VALIDATION_ERROR" });
    for (const address of ["test@test.com", "user@example.com", "buyer@mailinator.com", "test@gmail.com"]) {
      const failure = await signup.handler(context({ email: address, password: "strong-password-123", display_name: "Buyer" }))
        .then(() => null, (error: unknown) => error as { code?: string; details?: { field?: string; message?: string }[] });
      assert.equal(failure?.code, "VALIDATION_ERROR", address);
      assert.equal(failure?.details?.[0]?.field, "email", address);
      assert.match(failure?.details?.[0]?.message ?? "", /work email|temporary|complete email/i, address);
    }
  });
});
test("opaque refresh tokens are forwarded without inventing provider length constraints", async () => {
  const refreshRoute = authRoutes.find(r => r.path === "/auth/refresh")!;
  await mockFetch(async (_url, options) => {
    assert.equal(JSON.parse(String(options?.body)).refresh_token, "shortopaque");
    return Response.json({ user: verifiedUser, access_token: "access", refresh_token: "next" });
  }, async () => {
    const context = { config, body: async schema => parse(schema, { refresh_token: "shortopaque" }) } as Context;
    assert.ok((await refreshRoute.handler(context) as { session: unknown }).session);
  });
});

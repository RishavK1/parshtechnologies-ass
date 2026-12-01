import { randomBytes } from "node:crypto";
import { z } from "zod";
import { createApp } from "../app.ts";
import { readConfig } from "../config.ts";
import { createPool, transaction } from "../database.ts";
import { ApiError, parse, requireValue, safeError } from "../shared/errors.ts";
import { readBytes } from "../http/router.ts";
import { assertBrowserOrigin, openTokens, readSessionCookie, sealTokens, sessionCookie, sessionHash } from "./security.ts";
import { browserOperationAllowed, publicBrowserOperation } from "./access.ts";
import { authRequest } from "../supabase/auth.ts";

const tokensSchema = z.object({
  access_token: z.string().min(32).max(8192),
  refresh_token: z.string().min(1).max(4096),
  expires_at: z.number().optional(),
});
type Tokens = z.infer<typeof tokensSchema>;
type Profile = { id: string };
const duration = 7 * 24 * 60 * 60 * 1000;

export function createBrowserHandler(config = readConfig()) {
  const app = createApp(config);
  const pool = createPool(config);
  const responseHeaders = { "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" };
  async function service<T>(work: Parameters<typeof transaction<T>>[2]) {
    return transaction(pool, null, work, true);
  }
  async function internal(request: Request, path: string, method: string, body?: Uint8Array | string, token?: string) {
    const url = new URL(request.url);
    url.pathname = "/api/v1" + path;
    const headers = new Headers();
    headers.set("content-type", request.headers.get("content-type") ?? "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    for (const name of ["idempotency-key", "x-vercel-forwarded-for"]) {
      const value = request.headers.get(name); if (value) headers.set(name, value);
    }
    return app.handle(new Request(url, { method, headers, ...(body === undefined ? {} : { body: body as BodyInit }) }));
  }
  async function jsonBody(request: Request) {
    requireValue(request.headers.get("content-type")?.split(";")[0] === "application/json", 415, "JSON_REQUIRED", "Use application/json.");
    try { return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readBytes(request, 16384))); }
    catch (error) { if (error instanceof ApiError) throw error; throw new ApiError(400, "INVALID_JSON", "Use valid JSON."); }
  }
  async function establish(request: Request, value: unknown) {
    const tokens = parse(tokensSchema, value);
    const verified = await internal(request, "/me", "GET", undefined, tokens.access_token);
    requireValue(verified.ok, 401, "AUTH_REJECTED", "This session cannot be used. Sign in again.");
    const profile = (await verified.json()).data as Profile;
    const token = randomBytes(32).toString("base64url");
    await service(async db => {
      // Bounded cleanup, never scan or delete live sessions.
      await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash IN (SELECT token_hash FROM market_private.browser_sessions WHERE expires_at<now() LIMIT 50)");
      const previous = readSessionCookie(request);
      if (previous) await db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(previous)]);
      await db.query("INSERT INTO market_private.browser_sessions(token_hash,user_id,encrypted_tokens,expires_at) VALUES($1,$2,$3,$4)",
        [sessionHash(token), profile.id, sealTokens(tokens), new Date(Date.now() + duration)]);
    });
    return Response.json({ data: { signed_in: true } }, { headers: { ...responseHeaders, "set-cookie": sessionCookie(request, token) } });
  }
  async function current(request: Request): Promise<Tokens> {
    const token = readSessionCookie(request);
    requireValue(token, 401, "SESSION_EXPIRED", "Your session has ended. Sign in again.");
    function expiresSoon(tokens: Tokens) {
      let expiry = tokens.expires_at ?? 0;
      if (!expiry) {
        try { expiry = JSON.parse(Buffer.from(tokens.access_token.split(".")[1], "base64url").toString()).exp ?? 0; } catch { /* refresh through provider */ }
      }
      return expiry * 1000 < Date.now() + 60000;
    }
    // Ordinary reads do not need to serialize behind a session-wide write lock.
    // Still read the live row on EVERY request so local revocation is immediate.
    const existing = await service(async db => {
      const row = (await db.query("SELECT encrypted_tokens FROM market_private.browser_sessions WHERE token_hash=$1 AND expires_at>now()", [sessionHash(token)])).rows[0];
      requireValue(row, 401, "SESSION_EXPIRED", "Your session has ended. Sign in again.");
      return parse(tokensSchema, openTokens(row.encrypted_tokens));
    });
    if (!expiresSoon(existing)) return existing;
    return service(async db => {
      const row = (await db.query("SELECT encrypted_tokens FROM market_private.browser_sessions WHERE token_hash=$1 AND expires_at>now() FOR UPDATE", [sessionHash(token)])).rows[0];
      requireValue(row, 401, "SESSION_EXPIRED", "Your session has ended. Sign in again.");
      let tokens = parse(tokensSchema, openTokens(row.encrypted_tokens));
      if (expiresSoon(tokens)) {
        // The row lock coordinates refresh rotation across tabs AND app instances.
        const result = await internal(request, "/auth/refresh", "POST", JSON.stringify({ refresh_token: tokens.refresh_token }));
        if (!result.ok) {
          const payload = await result.json();
          if (result.status === 401 && payload.error?.code === "AUTH_REJECTED") {
            throw new ApiError(401, "SESSION_EXPIRED", "Your session has ended. Sign in again.");
          }
          throw new ApiError(result.status, payload.error?.code ?? "AUTH_UNAVAILABLE", "Your session could not be refreshed. Try again later.");
        }
        tokens = parse(tokensSchema, (await result.json()).data.session);
        await db.query("UPDATE market_private.browser_sessions SET encrypted_tokens=$2 WHERE token_hash=$1", [sessionHash(token), sealTokens(tokens)]);
      }
      return tokens;
    });
  }
  async function handle(request: Request): Promise<Response> {
    let clearCookie = false;
    try {
      const url = new URL(request.url);
      const path = url.pathname.slice("/api/browser".length);
      if (!["GET", "POST", "PATCH", "PUT", "DELETE"].includes(request.method)) throw new ApiError(405, "METHOD_NOT_ALLOWED", "Use an allowed method.");
      // Even public auth mutations are protected against login-CSRF.
      if (request.method !== "GET") assertBrowserOrigin(request);
      if (request.headers.get("sec-fetch-site") === "cross-site") throw new ApiError(403, "ORIGIN_REJECTED", "Use this application's page.");
      if (path === "/session" && request.method === "POST") return await establish(request, await jsonBody(request));
      if (["/auth/signup", "/auth/password/reset", "/auth/resend", "/auth/login", "/auth/verify"].includes(path)) {
        requireValue(request.method === "POST", 405, "METHOD_NOT_ALLOWED", "Use POST.");
        const body = JSON.stringify(await jsonBody(request));
        const result = await internal(request, path, "POST", body);
        if (!result.ok) return result;
        const payload = await result.json();
        if (payload.data?.session) return await establish(request, payload.data.session);
        return Response.json(payload, { headers: responseHeaders });
      }
      requireValue(browserOperationAllowed(request.method, path), 404, "NOT_FOUND", "This workspace endpoint is not available.");
      if (path === "/auth/logout" && request.method === "POST") {
        clearCookie = true;
        const cookie = readSessionCookie(request);
        // Commit local revocation before any external request; logout never refreshes.
        const row = cookie ? await service(async db => (await db.query(
          "DELETE FROM market_private.browser_sessions WHERE token_hash=$1 RETURNING encrypted_tokens", [sessionHash(cookie)])).rows[0]) : null;
        let providerRevoked = config.authMode !== "supabase";
        if (row && config.authMode === "supabase") {
          try {
            const tokens = parse(tokensSchema, openTokens(row.encrypted_tokens));
            // Provider verifies the existing token; no live business actor gate is needed to revoke it.
            await authRequest(config, "/logout?scope=local", undefined, tokens.access_token);
            providerRevoked = true;
          } catch { /* Local sign-out is complete; do not blindly retry provider side effects. */ }
        }
        return Response.json({ data: { signed_out: true, provider_revoked: providerRevoked } },
          { headers: { ...responseHeaders, "set-cookie": sessionCookie(request, "", true) } });
      }
      if (publicBrowserOperation(request.method, path) && !readSessionCookie(request)) {
        const body = request.method === "GET" ? undefined : await readBytes(request, 16384);
        const result = await internal(request, path, request.method, body);
        for (const [key, value] of Object.entries(responseHeaders)) result.headers.set(key, value);
        return result;
      }
      const body = request.method === "GET" ? undefined : await readBytes(request, path.endsWith("/content") ? 4 * 1024 * 1024 : 256 * 1024);
      const isPublic = publicBrowserOperation(request.method, path);
      const invalidate = async () => {
        const cookie = readSessionCookie(request);
        if (cookie) await service(db => db.query("DELETE FROM market_private.browser_sessions WHERE token_hash=$1", [sessionHash(cookie)]));
        clearCookie = true;
      };
      let tokens: Tokens | undefined;
      try { tokens = await current(request); }
      catch (error) {
        const safe = safeError(error);
        if (!isPublic || safe.status !== 401 || !["SESSION_EXPIRED", "INVALID_SESSION"].includes(safe.code)) throw error;
        await invalidate();
      }
      let result = await internal(request, path, request.method, body, tokens?.access_token);
      if (isPublic && tokens && result.status === 401) {
        const payload = await result.clone().json();
        if (["INVALID_SESSION", "AUTH_REJECTED"].includes(payload.error?.code)) {
          await invalidate();
          result = await internal(request, path, request.method, body);
        }
      }
      for (const [key, value] of Object.entries(responseHeaders)) result.headers.set(key, value);
      if (clearCookie) result.headers.set("set-cookie", sessionCookie(request, "", true));
      return result;
    } catch (error) {
      const safe = safeError(error);
      return Response.json({ error: { code: safe.code, message: safe.message, ...(safe.details ? { details: safe.details } : {}) } },
        { status: safe.status, headers: { ...responseHeaders, ...(clearCookie ? { "set-cookie": sessionCookie(request, "", true) } : {}) } });
    }
  }
  return { handle, close: async () => { await app.close(); await pool.end(); } };
}

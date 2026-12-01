import { randomUUID, createHash } from "node:crypto";
import type pg from "pg";
import type { z } from "zod";
import type { Actor } from "../auth.ts";
import { readActor, readIdentity } from "../auth.ts";
import type { Config } from "../config.ts";
import type { Db } from "../database.ts";
import { transaction } from "../database.ts";
import { ApiError, parse, requireValue, safeError } from "../shared/errors.ts";

export type Context = {
  request: Request;
  db: Db;
  actor: Actor | null;
  config: Config;
  params: Record<string, string>;
  query: Record<string, string>;
  body: <T>(schema: z.ZodType<T>) => Promise<T>;
  afterCommit: (work: () => Promise<unknown>) => void;
  withTransaction: <T>(work: (db: Db) => Promise<T>) => Promise<T>;
};
export type Route = {
  method: string;
  path: string;
  access: string;
  summary: string;
  handler: (context: Context) => Promise<unknown>;
};

export function route(method: string, path: string, access: string, summary: string, handler: Route["handler"]): Route {
  return { method, path, access, summary, handler };
}

export async function readBytes(request: Request, maximum: number): Promise<Uint8Array> {
  const declared = request.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maximum)) {
    throw new ApiError(413, "BODY_TOO_LARGE", "The request body is too large.");
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    size += part.value.length;
    if (size > maximum) {
      await reader.cancel();
      throw new ApiError(413, "BODY_TOO_LARGE", "The request body is too large.");
    }
    chunks.push(part.value);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result;
}

function matchPath(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split("/");
  const actual = path.split("/");
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < expected.length; i++) {
    if (expected[i].startsWith(":")) {
      try { params[expected[i].slice(1)] = decodeURIComponent(actual[i]); }
      catch { throw new ApiError(400, "INVALID_PATH", "The URL contains invalid encoding."); }
    }
    else if (expected[i] !== actual[i]) return null;
  }
  return params;
}

export function createHandler(pool: pg.Pool, config: Config, routes: Route[]) {
  // Local-process protection. A distributed limiter is required before public deployment.
  const windows = new Map<string, { starts: number; count: number }>();

  return async function handle(request: Request): Promise<Response> {
    const requestId = randomUUID();
    const headers = { "x-request-id": requestId, "cache-control": "no-store", "x-content-type-options": "nosniff" };
    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/$/, "");
      if (!path.startsWith("/api/v1/")) throw new ApiError(404, "NOT_FOUND", "Endpoint not found.");
      const localPath = path.slice("/api/v1".length);
      if (localPath === "/health" && request.method === "GET") {
        return Response.json({ data: { status: "ok" }, requestId }, { headers });
      }
      if (localPath === "/ready" && request.method === "GET") {
        await pool.query("SELECT 1 FROM market.categories LIMIT 1");
        await pool.query("SELECT 1 FROM market.background_jobs LIMIT 1");
        return Response.json({ data: { status: "ready", authentication: config.authMode }, requestId }, { headers });
      }
      const candidates = routes.map(item => ({ item, params: matchPath(item.path, localPath) })).filter(item => item.params !== null);
      if (!candidates.length) throw new ApiError(404, "NOT_FOUND", "Endpoint not found.");
      const selected = candidates.find(candidate => candidate.item.method === request.method);
      if (!selected) {
        return Response.json({ error: { code: "METHOD_NOT_ALLOWED", message: "Use an allowed method." }, requestId },
          { status: 405, headers: { ...headers, allow: candidates.map(candidate => candidate.item.method).join(", ") } });
      }
      if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
        const origin = request.headers.get("origin");
        requireValue(!origin || origin === url.origin, 403, "ORIGIN_REJECTED", "Use the application's own origin.");
      }
      // Bound unauthenticated provider work before attempting JWT verification.
      // Supabase adds its own Auth limits; distributed application limits belong at deployment.
      const preflightKey = selected.item.access === "auth-public" ? "preflight:auth" : "preflight:api";
      const preflightNow = Date.now();
      let preflight = windows.get(preflightKey);
      if (!preflight || preflightNow - preflight.starts > 60000) {
        preflight = { starts: preflightNow, count: 0 };
        windows.set(preflightKey, preflight);
      }
      if (++preflight.count > (config.environment === "test" ? 10000 : preflightKey === "preflight:auth" ? 60 : 2000)) {
        throw new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait a minute.");
      }
      const identity = selected.item.access === "auth-public" ? null : await readIdentity(request, config);
      const userId = identity?.id ?? null;
      if (config.authMode === "supabase") {
        // Vercel overwrites x-vercel-forwarded-for; never use arbitrary caller role headers.
        const address = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() : "local";
        const bucket = createHash("sha256").update(`${selected.item.access === "auth-public" ? "auth" : "api"}:${userId ?? address ?? "public"}`).digest("hex");
        const limit = await pool.query("SELECT market_private.take_rate_limit($1,$2) AS allowed",
          [bucket, selected.item.access === "auth-public" ? 30 : 300]);
        requireValue(limit.rows[0]?.allowed, 429, "RATE_LIMITED", "Too many requests. Please wait a minute.");
      }
      const key = userId ?? "public";
      const now = Date.now();
      if (windows.size > 10000) for (const [key, value] of windows) if (now - value.starts > 60000) windows.delete(key);
      let window = windows.get(key);
      if (!window || now - window.starts > 60000) { window = { starts: now, count: 0 }; windows.set(key, window); }
      if (++window.count > (config.environment === "test" ? 10000 : 300)) {
        throw new ApiError(429, "RATE_LIMITED", "Too many requests. Please wait a minute.");
      }
      const query: Record<string, string> = {};
      for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(query, key)) throw new ApiError(400, "DUPLICATE_QUERY", "Do not repeat query parameters.");
        query[key] = value;
      }
      const afterCommit: (() => Promise<unknown>)[] = [];
      let result = await transaction(pool, userId, async db => {
        if (identity?.sessionId) {
          const session = await db.query("SELECT market_private.active_auth_session($1) AS active", [identity.sessionId]);
          requireValue(session.rows[0]?.active, 401, "INVALID_SESSION", "The session has ended. Sign in again.");
        }
        const actor = await readActor(db, userId);
        let bodyRead = false;
        return selected.item.handler({
          request, db, actor, config, params: selected.params!, query,
          afterCommit: work => afterCommit.push(work),
          withTransaction: work => transaction(pool, userId, work),
          body: async schema => {
            if (bodyRead) throw new Error("A request body can only be read once.");
            bodyRead = true;
            if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
              throw new ApiError(415, "JSON_REQUIRED", "Use application/json.");
            }
            const bytes = await readBytes(request, 256 * 1024);
            let value: unknown;
            try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
            catch { throw new ApiError(400, "INVALID_JSON", "The request must contain valid UTF-8 JSON."); }
            return parse(schema, value);
          },
        });
      });
      // Payment initiation must be durable before contacting an external provider.
      // These awaited callbacks are request work, not an unreliable background queue.
      for (const work of afterCommit) result = await work();
      if (result instanceof Response) {
        for (const [name, value] of Object.entries(headers)) result.headers.set(name, value);
        return result;
      }
      return Response.json({ data: result, requestId }, { headers });
    } catch (error) {
      const safe = safeError(error);
      if (safe.status >= 500) console.error(JSON.stringify({
        event: "request_failed", requestId, code: safe.code,
        databaseCode: (error as { code?: string })?.code,
      }));
      return Response.json({ error: { code: safe.code, message: safe.message, ...(safe.details ? { details: safe.details } : {}) }, requestId },
        { status: safe.status, headers: { ...headers, ...(safe.status === 429 ? { "retry-after": "60" } : {}) } });
    }
  };
}

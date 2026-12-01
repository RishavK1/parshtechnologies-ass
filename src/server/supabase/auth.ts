import { z } from "zod";
import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";
import { supabaseConfig, supabaseRequest } from "./client.ts";

const userSchema = z.object({ id: z.uuid(), email: z.string().optional(), email_confirmed_at: z.string().nullable().optional() });
const claimsSchema = z.object({
  sub: z.uuid(), session_id: z.uuid(), iss: z.string(), aud: z.union([z.string(), z.array(z.string())]),
  exp: z.number(), nbf: z.number().optional(), role: z.literal("authenticated"),
});

export function bearerToken(request: Request): string {
  const value = request.headers.get("authorization");
  const match = /^Bearer ([A-Za-z0-9_.-]{32,16384})$/.exec(value ?? "");
  requireValue(match, 401, "INVALID_SESSION", "Use a valid bearer token.");
  return match[1];
}

export async function authRequest(config: Config, path: string, body?: unknown, token?: string, method = "POST") {
  const response = await supabaseRequest(config, `/auth/v1${path}`, {
    method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    if (response.status === 429) throw new ApiError(429, "AUTH_RATE_LIMITED", "Too many authentication attempts. Please wait.");
    if (response.status >= 500) throw new ApiError(503, "AUTH_UNAVAILABLE", "Authentication or email delivery is temporarily unavailable.");
    // Do not echo provider messages containing email addresses, tokens or internal details.
    throw new ApiError(response.status === 401 || response.status === 403 ? 401 : 400,
      "AUTH_REJECTED", "Authentication could not be completed. Check your details and email verification.");
  }
  if (response.status === 204 || response.headers.get("content-length") === "0") return {};
  const text = await response.text();
  try { return text ? JSON.parse(text) : {}; }
  catch { throw new ApiError(503, "AUTH_UNAVAILABLE", "Authentication returned an invalid response."); }
}

export async function supabaseIdentity(request: Request, config: Config) {
  const token = bearerToken(request);
  // Auth verifies the signature and the current user; decoding alone never establishes trust.
  const user = userSchema.safeParse(await authRequest(config, "/user", undefined, token, "GET"));
  requireValue(user.success, 401, "INVALID_SESSION", "The session is not valid.");
  let value: unknown;
  try {
    const parts = token.split(".");
    requireValue(parts.length === 3, 401, "INVALID_SESSION", "The session is not valid.");
    value = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch { throw new ApiError(401, "INVALID_SESSION", "The session is not valid."); }
  const parsed = claimsSchema.safeParse(value);
  requireValue(parsed.success, 401, "INVALID_SESSION", "The session is not valid.");
  const claims = parsed.data;
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  requireValue(claims.sub === user.data.id && claims.iss === `${supabaseConfig(config).url}/auth/v1` &&
    audience.includes("authenticated") && claims.exp > Date.now() / 1000 &&
    (claims.nbf === undefined || claims.nbf <= Date.now() / 1000),
  401, "INVALID_SESSION", "The session is not valid.");
  requireValue(user.data.email_confirmed_at, 403, "EMAIL_NOT_VERIFIED", "Verify your email before continuing.");
  return { id: user.data.id, sessionId: claims.session_id };
}

export function publicSession(value: Record<string, unknown>) {
  const user = userSchema.safeParse(value.user ?? value);
  return {
    user: user.success ? { id: user.data.id, email: user.data.email, email_verified: Boolean(user.data.email_confirmed_at) } : null,
    session: typeof value.access_token === "string" && typeof value.refresh_token === "string" ? {
      access_token: value.access_token, refresh_token: value.refresh_token,
      expires_in: value.expires_in, expires_at: value.expires_at, token_type: "bearer",
    } : null,
  };
}

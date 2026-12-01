import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { ApiError, requireValue } from "../shared/errors.ts";

export function assertBrowserOrigin(request: Request) {
  const url = new URL(request.url);
  requireValue(request.headers.get("origin") === url.origin &&
    request.headers.get("x-pt-browser") === "1" &&
    !["cross-site", "none"].includes(request.headers.get("sec-fetch-site") ?? ""),
  403, "ORIGIN_REJECTED", "Use the application's own page for this action.");
}

export { safeReturnPath } from "./return-path.ts";

function key() {
  const value = process.env.SESSION_ENCRYPTION_KEY ?? "";
  requireValue(value.length >= 43, 503, "SESSION_NOT_CONFIGURED", "Secure browser sessions are not configured.");
  return createHash("sha256").update(value).digest();
}
export function sealTokens(value: unknown) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), nonce);
  cipher.setAAD(Buffer.from("pt-market-browser-v1"));
  const content = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), content]).toString("base64url");
}
export function openTokens(value: string): unknown {
  const encryptionKey = key();
  try {
    const bytes = Buffer.from(value, "base64url");
    const cipher = createDecipheriv("aes-256-gcm", encryptionKey, bytes.subarray(0, 12));
    cipher.setAAD(Buffer.from("pt-market-browser-v1"));
    cipher.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8"));
  } catch { throw new ApiError(401, "SESSION_EXPIRED", "Your session has ended. Sign in again."); }
}
export const sessionHash = (value: string) => createHash("sha256").update(value).digest("hex");
export function cookieName(request: Request) { return new URL(request.url).protocol === "https:" ? "__Host-pt-session" : "pt-session"; }
export function readSessionCookie(request: Request) {
  const name = cookieName(request);
  const values = (request.headers.get("cookie") ?? "").split(";").map(part => part.trim()).filter(part => part.startsWith(name + "="));
  if (values.length !== 1) return null;
  const token = values[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
export function sessionCookie(request: Request, token: string, clear = false) {
  return `${cookieName(request)}=${clear ? "" : token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${clear ? 0 : 604800}${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;
}

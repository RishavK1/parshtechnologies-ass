import type { Config } from "../config.ts";
import { ApiError, requireValue } from "../shared/errors.ts";

export function supabaseConfig(config: Config) {
  requireValue(config.supabase, 503, "SUPABASE_NOT_CONNECTED", "Supabase is not configured.");
  return config.supabase;
}

// No retries on writes: a lost response does not mean the operation failed.
export async function supabaseRequest(config: Config, path: string, options: RequestInit = {}, secret = false) {
  const service = supabaseConfig(config);
  const headers = new Headers(options.headers);
  headers.set("apikey", secret ? service.secretKey : service.publishableKey);
  try {
    return await fetch(`${service.url}${path}`, {
      ...options, headers, signal: AbortSignal.timeout(15000), redirect: "error", cache: "no-store",
    });
  } catch {
    throw new ApiError(503, "SUPABASE_UNAVAILABLE", "The connected service is unavailable. Please try again.");
  }
}

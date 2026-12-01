import { resolve } from "node:path";
import { z } from "zod";
import { parse } from "./shared/errors.ts";
import type { PaymentProvider } from "./payments/provider.ts";

export type Config = {
  databaseUrl: string;
  environment: "development" | "test" | "production";
  authMode: "disabled" | "local";
  localTokens: Record<string, string>;
  storagePath: string;
  clock?: () => Date;
  paymentSecret?: string;
  offerLifetimeMs?: number;
  holdLifetimeMs?: number;
  paymentProvider?: PaymentProvider;
  workerSecret?: string;
};

export function readConfig(): Config {
  const environment = parse(z.enum(["development", "test", "production"]), process.env.APP_ENV ?? "development");
  const authMode = parse(z.enum(["disabled", "local"]), process.env.AUTH_MODE ?? "disabled");
  if ((environment === "production" || process.env.NODE_ENV === "production") && authMode === "local") {
    throw new Error("Local identity is prohibited in production.");
  }
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const url = new URL(databaseUrl);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("Use a PostgreSQL URL.");
  // Reject URL options that can read arbitrary certificate paths or weaken TLS.
  for (const key of url.searchParams.keys()) {
    if (!["sslmode"].includes(key)) throw new Error("Unsupported database URL option.");
  }
  if (url.searchParams.has("sslmode") && url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("Remote database connections must verify TLS.");
  }
  if (environment === "production" && ["127.0.0.1", "localhost"].includes(url.hostname) === false &&
      url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("Production remote PostgreSQL requires sslmode=verify-full.");
  }
  const tokens = parse(z.record(z.string().min(32), z.uuid()), JSON.parse(process.env.LOCAL_AUTH_TOKENS ?? "{}"));
  return {
    databaseUrl, environment, authMode, localTokens: tokens,
    storagePath: resolve(process.env.FILE_STORAGE_PATH ?? ".local/uploads"),
    paymentSecret: process.env.LOCAL_PAYMENT_SECRET,
    offerLifetimeMs: 7 * 24 * 60 * 60 * 1000,
    holdLifetimeMs: 30 * 60 * 1000,
    workerSecret: process.env.JOBS_WORKER_SECRET,
  };
}

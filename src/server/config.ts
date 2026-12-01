import { resolve } from "node:path";
import { z } from "zod";
import { parse } from "./shared/errors.ts";
import type { PaymentProvider } from "./payments/provider.ts";

export type Config = {
  databaseUrl: string;
  environment: "development" | "test" | "production";
  authMode: "disabled" | "local" | "supabase";
  localTokens: Record<string, string>;
  storagePath: string;
  clock?: () => Date;
  paymentSecret?: string;
  offerLifetimeMs?: number;
  holdLifetimeMs?: number;
  paymentProvider?: PaymentProvider;
  workerSecret?: string;
  razorpay?: { keyId: string; keySecret: string; webhookSecret: string };
  smtp?: { user: string; password: string };
  supabase?: {
    url: string;
    publishableKey: string;
    secretKey: string;
    filesBucket: string;
    documentsBucket: string;
    redirectUrl?: string;
  };
};

export function readConfig(): Config {
  const environment = parse(z.enum(["development", "test", "production"]), process.env.APP_ENV ?? "development");
  const authMode = parse(z.enum(["disabled", "local", "supabase"]), process.env.AUTH_MODE ?? "disabled");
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
  if ((environment === "production" || authMode === "supabase") && ["127.0.0.1", "localhost"].includes(url.hostname) === false &&
      url.searchParams.get("sslmode") !== "verify-full") {
    throw new Error("Production remote PostgreSQL requires sslmode=verify-full.");
  }
  const tokens = parse(z.record(z.string().min(32), z.uuid()), JSON.parse(process.env.LOCAL_AUTH_TOKENS ?? "{}"));
  let supabase: Config["supabase"];
  if (authMode === "supabase") {
    const service = new URL(process.env.SUPABASE_URL ?? "");
    if (service.protocol !== "https:" || service.username || service.password || service.search || service.hash ||
        service.pathname !== "/" || !/^[a-z0-9]+\.supabase\.co$/.test(service.hostname)) {
      throw new Error("Use the trusted HTTPS Supabase project origin.");
    }
    const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
    const secretKey = process.env.SUPABASE_SECRET_KEY;
    if (!publishableKey?.startsWith("sb_publishable_") || !secretKey?.startsWith("sb_secret_")) {
      throw new Error("Use a Supabase publishable key and a separate server-only secret key.");
    }
    const project = service.hostname.split(".")[0];
    if (![ "pt_market_app", `pt_market_app.${project}` ].includes(decodeURIComponent(url.username)) ||
        ["localhost", "127.0.0.1"].includes(url.hostname)) {
      throw new Error("Hosted mode requires the project's restricted pt_market_app connection.");
    }
    const redirectUrl = process.env.AUTH_REDIRECT_URL;
    if (redirectUrl) {
      const redirect = new URL(redirectUrl);
      if (redirect.username || redirect.password || redirect.hash ||
          (redirect.protocol !== "https:" && !(environment !== "production" && redirect.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(redirect.hostname)))) throw new Error("Use a trusted authentication redirect.");
    }
    supabase = {
      url: service.origin, publishableKey, secretKey, redirectUrl,
      filesBucket: process.env.SUPABASE_FILES_BUCKET ?? "pt-market-files",
      documentsBucket: process.env.SUPABASE_DOCUMENTS_BUCKET ?? "pt-market-documents",
    };
    for (const bucket of [supabase.filesBucket, supabase.documentsBucket]) {
      if (!/^[a-z0-9-]{1,63}$/.test(bucket)) throw new Error("Invalid storage bucket.");
    }
    if (supabase.filesBucket === supabase.documentsBucket) throw new Error("Use separate file and document buckets.");
  }
  return {
    databaseUrl, environment, authMode, localTokens: tokens, supabase,
    storagePath: resolve(process.env.FILE_STORAGE_PATH ?? ".local/uploads"),
    paymentSecret: process.env.LOCAL_PAYMENT_SECRET,
    offerLifetimeMs: 7 * 24 * 60 * 60 * 1000,
    holdLifetimeMs: 30 * 60 * 1000,
    workerSecret: process.env.JOBS_WORKER_SECRET,
    ...(process.env.RAZORPAY_KEY_ID ? { razorpay: parse(z.object({
      keyId: z.string().regex(/^rzp_test_[A-Za-z0-9]+$/),
      keySecret: z.string().min(12), webhookSecret: z.string().min(32),
    }), { keyId: process.env.RAZORPAY_KEY_ID, keySecret: process.env.RAZORPAY_KEY_SECRET,
      webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET }) } : {}),
    ...(process.env.SMTP_USER ? { smtp: parse(z.object({
      user: z.email().regex(/@gmail\.com$/), password: z.string().regex(/^[A-Za-z]{16}$/),
    }), { user: process.env.SMTP_USER, password: process.env.SMTP_PASSWORD }) } : {}),
  };
}

import { z } from "zod";
import type { Route } from "../http/router.ts";
import { route } from "../http/router.ts";
import { signedIn } from "../auth.ts";
import { requireValue } from "../shared/errors.ts";
import { emailAddressProblem } from "../shared/email.ts";
import { authRequest, bearerToken, publicSession } from "./auth.ts";
import { supabaseConfig } from "./client.ts";

const email = z.email().max(254);
const signupEmail = z.string().trim().superRefine((value, ctx) => {
  const problem = emailAddressProblem(value);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
}).pipe(email);
const password = z.string().min(12).max(128);
const signup = z.object({ email: signupEmail, password, display_name: z.string().trim().min(1).max(160) }).strict();
const credentials = z.object({ email, password: z.string().min(1).max(128) }).strict();
// Refresh tokens are opaque; their length/format is controlled by the provider.
const refresh = z.object({ refresh_token: z.string().min(1).max(4096) }).strict();

export const authRoutes: Route[] = [
  route("POST", "/auth/signup", "auth-public", "Register and request email verification", async ctx => {
    const body = await ctx.body(signup);
    const service = supabaseConfig(ctx.config);
    const query = service.redirectUrl ? `?redirect_to=${encodeURIComponent(service.redirectUrl)}` : "";
    await authRequest(ctx.config, `/signup${query}`, { email: body.email, password: body.password, data: { display_name: body.display_name } });
    // Same reply for existing and new addresses, without exposing provider user records.
    return { verification_required: true, message: "Check your email to continue." };
  }),
  route("POST", "/auth/login", "auth-public", "Sign in with verified email and password", async ctx => {
    return publicSession(await authRequest(ctx.config, "/token?grant_type=password", await ctx.body(credentials)));
  }),
  route("POST", "/auth/refresh", "auth-public", "Rotate an authentication session", async ctx => {
    return publicSession(await authRequest(ctx.config, "/token?grant_type=refresh_token", await ctx.body(refresh)));
  }),
  route("POST", "/auth/verify", "auth-public", "Verify a signup or recovery email token", async ctx => {
    const body = await ctx.body(z.object({
      token_hash: z.string().regex(/^[A-Za-z0-9_-]{32,256}$/), type: z.enum(["signup", "recovery", "email"]),
    }).strict());
    return publicSession(await authRequest(ctx.config, "/verify", body));
  }),
  route("POST", "/auth/password/reset", "auth-public", "Request a password recovery email", async ctx => {
    const body = await ctx.body(z.object({ email }).strict());
    const service = supabaseConfig(ctx.config);
    const query = service.redirectUrl ? `?redirect_to=${encodeURIComponent(service.redirectUrl)}` : "";
    await authRequest(ctx.config, `/recover${query}`, body);
    return { message: "If the account exists, check your email to continue." };
  }),
  route("POST", "/auth/resend", "auth-public", "Resend a signup verification email", async ctx => {
    const body = await ctx.body(z.object({ email }).strict());
    const service = supabaseConfig(ctx.config);
    const query = service.redirectUrl ? `?redirect_to=${encodeURIComponent(service.redirectUrl)}` : "";
    await authRequest(ctx.config, `/resend${query}`, { ...body, type: "signup" });
    return { message: "If verification is required, check your email." };
  }),
  route("PUT", "/auth/password", "signed-in", "Update password after sign-in or email recovery", async ctx => {
    signedIn(ctx.actor);
    const body = await ctx.body(z.object({ password }).strict());
    await authRequest(ctx.config, "/user", body, bearerToken(ctx.request), "PUT");
    return { updated: true };
  }),
  route("POST", "/auth/logout", "signed-in", "Revoke the current authentication session", async ctx => {
    signedIn(ctx.actor);
    requireValue(ctx.config.authMode === "supabase", 503, "AUTH_NOT_CONNECTED", "Connect hosted authentication.");
    await authRequest(ctx.config, "/logout?scope=local", undefined, bearerToken(ctx.request));
    return { signed_out: true };
  }),
];

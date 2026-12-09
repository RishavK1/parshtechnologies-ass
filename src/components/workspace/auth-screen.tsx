"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, RequestError } from "./api";
import { ActionForm, Brand, Field, Notice, PasswordField } from "./ui";
import { Icon } from "../home/icons";
import { safeReturnPath } from "../../server/browser/return-path";
import { emailAddressProblem } from "../../server/shared/email";
import { useSessionProfile } from "../home/live";
import { WorkspaceLink } from "./navigation";
import "./auth-results.css";

export type AuthMode = "login" | "signup" | "verify-email" | "forgot-password" | "reset-password" | "callback";
const titles: Record<AuthMode, [string, string]> = {
  login: ["Good to have you back.", "Sign in to pick up where your business left off."],
  signup: ["A better way to buy starts here.", "Create your account. Set up your business next."],
  "verify-email": ["Check your inbox.", "Open the confirmation link in your email to continue."],
  "forgot-password": ["Let’s get you back in.", "We’ll email you a link to choose a new password."],
  "reset-password": ["Make a fresh start.", "Choose a strong password you don’t use elsewhere."],
  callback: ["Confirming your account.", "One moment while we check your email link."],
};

export function AuthScreen({ initialMode }: { initialMode: AuthMode }) {
  const router = useRouter();
  const session = useSessionProfile();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [error, setError] = useState(""), [status, setStatus] = useState("");
  const [email, setEmail] = useState(""), [cooldown, setCooldown] = useState(0);
  const [linkReady, setLinkReady] = useState(initialMode !== "reset-password");
  const [linkFailure, setLinkFailure] = useState<"expired" | "unavailable" | null>(null);
  const [recoveryFlow, setRecoveryFlow] = useState(initialMode === "reset-password");
  const started = useRef(false);
  const entryMode = mode === "login" || mode === "signup";
  useEffect(() => {
    // Recovery, reset, verification and callback sessions must finish their own flow.
    if (entryMode && session.state === "authenticated" && session.profile?.status === "active") {
      router.replace(safeReturnPath(new URLSearchParams(location.search).get("returnTo")));
    }
  }, [entryMode, session.state, session.profile, router]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    if (initialMode !== "callback" && initialMode !== "reset-password") return;
    if (started.current) return; started.current = true;
    const hash = new URLSearchParams(location.hash.slice(1)), query = new URLSearchParams(location.search);
    setRecoveryFlow(initialMode === "reset-password" || hash.get("type") === "recovery" || query.get("type") === "recovery");
    history.replaceState(null, "", location.pathname);
    async function check() {
      if (initialMode === "reset-password") { await api("/me"); setLinkReady(true); return; }
      if (hash.get("error") || query.get("error")) throw new Error("This link has expired or is invalid. Request a new email to continue.");
      if (hash.get("access_token") && hash.get("refresh_token")) {
        await api("/session", { method: "POST", body: { access_token: hash.get("access_token"), refresh_token: hash.get("refresh_token") } });
      } else if (query.get("token_hash")) {
        await api("/auth/verify", { method: "POST", body: { token_hash: query.get("token_hash"), type: query.get("type") } });
      } else throw new Error("There is no confirmation in this link. Sign in or request a new email.");
      if (hash.get("type") === "recovery" || query.get("type") === "recovery") { setMode("reset-password"); setLinkReady(true); }
      else { setStatus("Your email is confirmed. You’re ready to set up your workspace."); }
    }
    check().catch(err => {
      const unavailable = err instanceof RequestError && (err.status === 0 || err.status >= 500);
      setLinkFailure(unavailable ? "unavailable" : "expired");
      // Never render callback parameters or provider/server diagnostics.
      setError(unavailable ? "We could not confirm the result. Try signing in to check your access, or request a fresh email link." : "This link is missing, invalid or has expired. Request a fresh link and use the most recent email.");
    });
  }, [initialMode]);
  const resultFlow = ["callback", "verify-email", "reset-password"].includes(mode) || !!status;
  const [title, subtitle] = status ? [
    mode === "callback" ? "Email confirmed." : mode === "reset-password" ? "Password updated." : "Check your inbox.",
    mode === "callback" ? "Your account is ready for the next step." : mode === "reset-password" ? "Your new password is ready to use." : "Use the latest email link to continue.",
  ] : linkFailure ? [
    linkFailure === "expired" ? "This link can’t be used." : "We couldn’t check your link.",
    recoveryFlow ? "You can request a new password recovery email." : "You can request a new confirmation email or sign in.",
  ] : titles[mode];
  return <div className="auth-page">
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="auth-header"><Brand /><WorkspaceLink href="/" className="text-button"><Icon name="arrow" className="back-arrow" />Back to marketplace</WorkspaceLink></header>
    <main className={`auth-main auth-flow${resultFlow ? " auth-flow-result" : ""}`} id="main">
      <div className={`auth-title-mark${status ? " auth-mark-success" : linkFailure ? " auth-mark-error" : ""}`}><Icon name={status ? "check" : linkFailure ? "shield" : mode === "verify-email" || mode === "forgot-password" ? "message" : "box"} /></div>
      <h1>{title}</h1><p className="auth-subtitle">{subtitle}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {entryMode && session.state !== "guest" ? <div className="auth-result">
        {session.state === "error" ? <><Notice tone="error">{session.error}</Notice><button className="button button-secondary" type="button" onClick={() => void session.refresh()}>Try again</button></> :
        session.profile && session.profile.status !== "active" ? <Notice tone="error" title="This account is unavailable.">Workspace access is restricted. Contact the platform administrator for a review.</Notice> :
        <div className="auth-session-placeholder" role="status"><span className="sr-only">{session.state === "authenticated" ? "Opening your workspace…" : "Checking your session…"}</span><div className="loading-placeholder" /><div className="loading-placeholder" /><div className="loading-placeholder" /></div>}
      </div> : status ? <div className="auth-result"><Notice tone="success">{status}</Notice><div className="auth-result-actions"><WorkspaceLink className="button button-primary" href={mode === "callback" ? "/workspaces" : "/login"}>{mode === "callback" ? "Continue to your workspace" : "Back to sign in"}<Icon name="arrow" /></WorkspaceLink>{mode === "forgot-password" && <button type="button" className="button button-secondary" onClick={() => setStatus("")}>Request another recovery email</button>}</div></div> :
      mode === "callback" ? <div className="auth-result">{!error ? <div className="auth-checking" role="status"><span className="app-spinner" aria-hidden="true" /><span>Checking your secure email link…</span></div> : <div className="auth-result-actions"><WorkspaceLink className="button button-primary" href={recoveryFlow ? "/forgot-password" : "/verify-email"}>{recoveryFlow ? "Request a recovery link" : "Request another email"}</WorkspaceLink><WorkspaceLink className="button button-secondary" href="/login">Back to sign in</WorkspaceLink></div>}</div> :
      mode === "verify-email" ? <>
        <Notice>Check your spam folder too. Keep this page open if you need to request another link.</Notice>
        <ActionForm warnOnLeave={false} disabled={cooldown > 0} successMessage="If confirmation is needed for this address, an email is on its way. Use the latest link." submit={cooldown ? `Try again in ${cooldown}s` : "Resend confirmation"} onSave={async data => {
          if (cooldown) throw new Error(`Please wait ${cooldown} seconds before trying again.`);
          await api("/auth/resend", { method: "POST", body: { email: data.get("email") } });
          setCooldown(60);
        }}><Field label="Email address" name="email" type="email" autoComplete="email" defaultValue={email} required maxLength={254} /></ActionForm>
        <p className="auth-switch">Already confirmed? <a href="/login">Sign in</a></p>
      </> : mode === "reset-password" ? <>
        {linkReady ? <ActionForm submit="Update password" onSave={async data => {
          await api("/auth/password", { method: "PUT", body: { password: data.get("password") } });
          setStatus("Password updated. Use your new password next time you sign in.");
        }}><PasswordField label="New password" /><PasswordField label="Confirm new password" name="confirm_password" /><p className="field-hint">At least 12 characters. A long, unique phrase works well.</p></ActionForm> :
        !error ? <div className="auth-checking" role="status"><span className="app-spinner" aria-hidden="true" /><span>Checking your recovery session…</span></div> : <div className="auth-result-actions"><WorkspaceLink href="/forgot-password" className="button button-primary">Request a new recovery link</WorkspaceLink><WorkspaceLink href="/login" className="button button-secondary">Back to sign in</WorkspaceLink></div>}
      </> :
      <ActionForm warnOnLeave={false} key={mode} submit={mode === "login" ? "Sign in" : mode === "signup" ? "Create account" : "Send recovery link"} onSave={async data => {
        const userEmail = String(data.get("email")); setEmail(userEmail);
        if (mode === "signup") {
          const problem = emailAddressProblem(userEmail);
          if (problem) throw new Error(problem);
        }
        if (mode === "login") {
          await api("/auth/login", { method: "POST", body: { email: userEmail, password: data.get("password") } });
          // Re-read the server profile before redirecting; never infer identity from a write.
          await session.refresh();
        } else if (mode === "signup") {
          await api("/auth/signup", { method: "POST", body: { display_name: data.get("display_name"), email: userEmail, password: data.get("password") } });
          setMode("verify-email");
        } else {
          await api("/auth/password/reset", { method: "POST", body: { email: userEmail } });
          setStatus("If an account exists for that address, a recovery link is on its way.");
        }
      }}>
        {mode === "signup" && <Field label="Your name" name="display_name" autoComplete="name" placeholder="How should we address you?" minLength={1} maxLength={160} required />}
        <Field label="Email address" name="email" type="email" autoComplete="email" placeholder="you@company.com" maxLength={254} required />
        {mode === "signup" && <p className="field-hint">Use your work email or a Gmail address. Test and temporary addresses are not accepted.</p>}
        {mode !== "forgot-password" && <PasswordField minLength={mode === "login" ? 1 : 12} autoComplete={mode === "login" ? "current-password" : "new-password"} />}
        {mode === "signup" && <><PasswordField label="Confirm password" name="confirm_password" /><p className="field-hint">Use at least 12 characters. You’ll choose your business type after confirming your email.</p></>}
        {mode === "login" && <div className="auth-form-link"><a href="/forgot-password">Forgot password?</a></div>}
      </ActionForm>}
      {!["verify-email", "callback", "reset-password"].includes(mode) && (!entryMode || session.state === "guest") && !status && <p className="auth-switch">{mode === "login" ? <>New to PT Market? <a href="/signup">Create an account</a></> : <>Already have an account? <a href="/login">Sign in</a></>}</p>}
      <div className="auth-security"><Icon name="shield" /><span>Business buying, with your details protected.</span></div>
    </main>
    <footer className="auth-footer"><span>© 2026 PT Market</span><span>Made for the business you’re building.</span></footer>
  </div>;
}

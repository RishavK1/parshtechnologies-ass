"use client";

import { useEffect, useRef, useState } from "react";
import { api, message } from "./api";
import { ActionForm, Brand, Field, Notice, PasswordField } from "./ui";
import { Icon } from "../home/icons";
import { safeReturnPath } from "../../server/browser/return-path";
import { useSessionProfile } from "../home/live";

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
  const session = useSessionProfile();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [error, setError] = useState(""), [status, setStatus] = useState("");
  const [email, setEmail] = useState(""), [cooldown, setCooldown] = useState(0);
  const [linkReady, setLinkReady] = useState(initialMode !== "reset-password");
  const started = useRef(false);
  const entryMode = mode === "login" || mode === "signup";
  useEffect(() => {
    // Recovery, reset, verification and callback sessions must finish their own flow.
    if (entryMode && session.state === "authenticated" && session.profile?.status === "active") {
      location.replace(safeReturnPath(new URLSearchParams(location.search).get("returnTo")));
    }
  }, [entryMode, session.state, session.profile]);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  useEffect(() => {
    if (initialMode !== "callback" && initialMode !== "reset-password") return;
    if (started.current) return; started.current = true;
    const hash = new URLSearchParams(location.hash.slice(1)), query = new URLSearchParams(location.search);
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
    check().catch(err => setError(message(err)));
  }, [initialMode]);
  const [title, subtitle] = titles[mode];
  return <div className="auth-page">
    <a className="skip-link" href="#main">Skip to content</a>
    <header className="auth-header"><Brand /><a href="/" className="text-button"><Icon name="arrow" className="back-arrow" />Back to marketplace</a></header>
    <main className="auth-main" id="main">
      <div className="auth-title-mark"><Icon name={mode === "verify-email" || mode === "forgot-password" ? "message" : "box"} /></div>
      <h1>{title}</h1><p className="auth-subtitle">{subtitle}</p>
      {error && <Notice tone="error">{error}</Notice>}
      {entryMode && session.state !== "guest" ? <div className="auth-result">
        {session.state === "error" ? <><Notice tone="error">{session.error}</Notice><button className="button button-secondary" type="button" onClick={() => void session.refresh()}>Try again</button></> :
        session.profile && session.profile.status !== "active" ? <Notice tone="error" title="This account is unavailable.">Workspace access is restricted. Contact the platform administrator for a review.</Notice> :
        <p role="status">{session.state === "authenticated" ? "Opening your workspace…" : "Checking your session…"}</p>}
      </div> : status ? <div className="auth-result"><Notice tone="success">{status}</Notice><a className="button button-primary" href={mode === "callback" ? "/workspaces" : "/login"}>{mode === "callback" ? "Continue to your workspace" : "Back to sign in"}<Icon name="arrow" /></a></div> :
      mode === "callback" ? <div className="auth-result">{!error && <span className="app-spinner" aria-label="Checking account link" />}{error && <><a className="button button-secondary" href="/verify-email">Request another email</a><a className="text-button" href="/forgot-password">Reset your password</a></>}</div> :
      mode === "verify-email" ? <>
        <Notice>Check your spam folder too. Keep this page open if you need to request another link.</Notice>
        <ActionForm disabled={cooldown > 0} successMessage="Confirmation email requested. Check your inbox." submit={cooldown ? `Try again in ${cooldown}s` : "Resend confirmation"} onSave={async data => {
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
        !error ? <p role="status">Checking your recovery session…</p> : <a href="/forgot-password" className="button button-secondary">Request a new recovery link</a>}
      </> :
      <ActionForm warnOnLeave={false} key={mode} submit={mode === "login" ? "Sign in" : mode === "signup" ? "Create account" : "Send recovery link"} onSave={async data => {
        const userEmail = String(data.get("email")); setEmail(userEmail);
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

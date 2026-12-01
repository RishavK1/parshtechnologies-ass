import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { safeReturnPath } from "../src/server/browser/return-path.ts";

const source = (file: string) => readFile(new URL(`../src/components/${file}`, import.meta.url), "utf8");

test("session redirects preserve safe internal destinations and reject external/looping routes", () => {
  for (const path of [null, "", "https://evil.invalid", "//evil.invalid", "/\\evil.invalid", "/\nunsafe", "/api/browser/me", "/login", "/signup", "/auth/callback", "/login?returnTo=/signup"]) {
    assert.equal(safeReturnPath(path), "/workspaces", String(path));
  }
  assert.equal(safeReturnPath("/workspaces/account?tab=security#password"), "/workspaces/account?tab=security#password");
});

test("root session profile uses HttpOnly gateway without credential persistence", async () => {
  const text = await source("home/live.tsx");
  assert.match(text, /export function SessionProfileProvider/);
  assert.match(text, /api<Profile>\("\/me", \{ signal: controller\.signal \}\)/);
  assert.doesNotMatch(text, /localStorage|sessionStorage|document\.cookie|access_token|refresh_token/);
  assert.match(text, /error instanceof RequestError && error\.status === 401/);
  assert.match(text, /state: "error", error: "Your session could not be checked/);
});

test("session revalidation cancels stale responses and handles restore, expiry and cross-tab changes", async () => {
  const text = await source("home/live.tsx");
  assert.match(text, /current\.current\?\.abort\(\)/);
  assert.match(text, /if \(controller\.signal\.aborted\) return null/);
  assert.match(text, /setSession\(\{ profile: null, state: "loading", error: "" \}\)/);
  for (const event of ["focus", "pageshow", "visibilitychange"]) assert.ok(text.includes(`"${event}"`));
  assert.match(text, /setInterval\(revalidate, 60_000\)/);
  assert.match(text, /new BroadcastChannel\("pt-market-auth"\)/);
  assert.match(text, /event\.data === "signed-out"\) invalidate\(\)/);
  assert.match(text, /else void refresh\(\)/);
  assert.match(text, /clearInterval\(timer\); channel\?\.close\(\)/);
});

test("homepage desktop/mobile share session actions, with signup only for confirmed guests", async () => {
  const text = await source("home/homepage.tsx");
  assert.match(text, /const session = useSessionProfile\(\)/);
  assert.match(text, /function accountAction\(mobile = false\)/);
  assert.ok(text.includes("{accountAction()}"));
  assert.ok(text.includes("{accountAction(true)}"));
  assert.match(text, /mobile \? "Your workspace" : "Dashboard"/);
  assert.match(text, /session\.state === "guest" && <WorkspaceLink href="\/signup"/);
  assert.match(text, /session\.state === "loading".*Checking session/s);
  assert.match(text, /session\.state === "error".*Retry session/s);
});

test("only login/signup auto-redirect active sessions; recovery workflows keep their own gate", async () => {
  const text = await source("workspace/auth-screen.tsx");
  assert.match(text, /const entryMode = mode === "login" \|\| mode === "signup"/);
  assert.match(text, /if \(entryMode && session\.state === "authenticated" && session\.profile\?\.status === "active"\)/);
  assert.match(text, /router\.replace\(safeReturnPath\(new URLSearchParams\(location\.search\)\.get\("returnTo"\)\)\)/);
  assert.match(text, /entryMode && session\.state !== "guest"/);
  assert.match(text, /session\.profile\.status !== "active".*This account is unavailable/s);
  assert.match(text, /if \(initialMode !== "callback" && initialMode !== "reset-password"\) return/);
  assert.match(text, /setMode\("reset-password"\); setLinkReady\(true\)/);
  assert.match(text, /await session\.refresh\(\)/);
});

test("home data keys include confirmed identity and disappear while session is uncertain", async () => {
  const text = await source("home/live.tsx");
  assert.match(text, /const scope = session \? `\$\{session\.state\}:\$\{session\.profile\?\.id \?\? ""\}`/);
  assert.match(text, /const key = `\$\{scope\}:\$\{revision\}:\$\{path\}`/);
  assert.match(text, /data: ready \? current\?\.data : undefined/);
  assert.match(text, /if \(path && ready\) api<T>/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { api, AUTH_INVALID_EVENT, downloadPrivate, RequestError, uploadPrivateFile } from "../src/components/workspace/api.ts";

const require = createRequire(import.meta.url);
type Element = { props: Record<string, any> };

// Execute the real navigation component with deterministic hooks, no browser/server.
function navigationHarness() {
  let pathname = "/workspaces/a";
  let cursor = 0;
  const states: any[] = [], effects: { deps: unknown[]; cleanup?: () => void }[] = [];
  let pendingEffects: (() => void)[] = [];
  let context: any;
  let blocks: unknown[] = [];
  let accepted = true;
  const timers = new Map<number, () => void>();
  const pushes: string[] = [], replacements: string[] = [];
  const location = { pathname, href: "https://market.test" + pathname };
  const react = {
    createContext: () => ({ Provider: "provider" }),
    useContext: () => context,
    useState: (initial: any) => {
      const slot = cursor++;
      if (!(slot in states)) states[slot] = initial;
      return [states[slot], (value: any) => { states[slot] = value; }];
    },
    useEffect: (callback: () => void | (() => void), deps: unknown[]) => {
      const slot = cursor++;
      const previous = effects[slot];
      if (!previous || deps.some((value, index) => !Object.is(value, previous.deps[index]))) {
        pendingEffects.push(() => { previous?.cleanup?.(); effects[slot] = { deps, cleanup: callback() || undefined }; });
      }
    },
  };
  const module = { exports: {} as any };
  const source = ts.transpileModule(readFileSync("src/components/workspace/navigation.tsx", "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  runInNewContext(source, {
    module, exports: module.exports, location, URL,
    setTimeout: (callback: () => void) => { const id = timers.size + 1; timers.set(id, callback); return id; },
    clearTimeout: (id: number) => timers.delete(id),
    require: (id: string) => {
      if (id === "react") return react;
      if (id === "react/jsx-runtime") return { jsx: (type: any, props: any) => ({ type, props }) };
      if (id === "next/link") return { default: "link" };
      if (id === "next/navigation") return { usePathname: () => pathname, useRouter: () => ({
        push: (href: string) => pushes.push(href), replace: (href: string) => replacements.push(href),
      }) };
      if (id === "./guard") return { navigationBlocks: () => blocks, confirmNavigation: async () => accepted };
      return require(id);
    },
  });
  function render() {
    cursor = 0;
    const element: Element = module.exports.WorkspaceNavigation({ children: null });
    context = element.props.value;
    const work = pendingEffects; pendingEffects = [];
    work.forEach(effect => effect());
    return context;
  }
  return {
    render, timers, pushes, replacements,
    path(value: string) { pathname = value; location.pathname = value; location.href = "https://market.test" + value; },
    block(value: boolean) { blocks = value ? [{ message: "Unsaved edits" }] : []; },
    accept(value: boolean) { accepted = value; },
    link(props: any): Element { return module.exports.WorkspaceLink(props); },
  };
}

test("navigation intent ends on arrival and cannot revive after browser Back", () => {
  const app = navigationHarness();
  app.render().start("/workspaces/b?tab=orders#latest");
  assert.equal(app.render().pending, true);
  app.path("/workspaces/b");
  assert.equal(app.render().pending, false);
  app.path("/workspaces/a");
  assert.equal(app.render().pending, false);
  assert.equal(app.timers.size, 0);
});

test("unrelated pathname cancels pending navigation and stale retry targets", () => {
  const app = navigationHarness();
  app.render().start("/workspaces/b");
  app.render();
  app.path("/workspaces/c");
  assert.equal(app.render().pending, false);
  assert.equal(app.render().stalled, "");
  assert.equal(app.timers.size, 0);
  app.render().start("/workspaces/d?q=1#retry");
  app.render();
  [...app.timers.values()][0]();
  assert.equal(app.render().stalled, "/workspaces/d?q=1#retry");
  app.path("/workspaces/a");
  assert.equal(app.render().stalled, "");
});

test("caller cancellation prevents both direct and confirmed navigation", async () => {
  for (const blocked of [false, true]) {
    const app = navigationHarness();
    app.render(); app.block(blocked);
    let prevented = 0;
    app.link({ href: "/workspaces/b", onNavigate: (event: any) => event.preventDefault() }).props.onNavigate({ preventDefault() { prevented++; } });
    await Promise.resolve();
    assert.ok(prevented > 0);
    assert.deepEqual(app.pushes, []);
    assert.equal(app.render().pending, false);
  }
});

test("confirmed object href retains query arrays and hash; declined intent stays put", async () => {
  const app = navigationHarness();
  app.render(); app.block(true);
  const props = { href: { pathname: "/workspaces/b", query: { tag: ["one", "two"], q: "a b" }, hash: "latest" }, replace: true };
  app.link(props).props.onNavigate({ preventDefault() {} });
  await Promise.resolve();
  assert.deepEqual(app.replacements, ["/workspaces/b?tag=one&tag=two&q=a+b#latest"]);
  const declined = navigationHarness();
  declined.render(); declined.block(true); declined.accept(false);
  declined.link(props).props.onNavigate({ preventDefault() {} });
  await Promise.resolve();
  assert.deepEqual(declined.replacements, []);
  assert.equal(declined.render().pending, false);
});

test("confirmation cannot apply an old intent after unrelated navigation", async () => {
  const app = navigationHarness();
  app.render(); app.block(true);
  app.link({ href: "/workspaces/b" }).props.onNavigate({ preventDefault() {} });
  app.path("/workspaces/c");
  await Promise.resolve();
  assert.deepEqual(app.pushes, []);
});

test("protected API failures emit auth invalidation, public auth and ordinary denial do not", async () => {
  const previousFetch = globalThis.fetch;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const events: RequestError[] = [];
  const target = new EventTarget();
  target.addEventListener(AUTH_INVALID_EVENT, event => events.push((event as CustomEvent<RequestError>).detail));
  Object.defineProperty(globalThis, "window", { configurable: true, value: target });
  try {
    for (const path of ["/me", "/orders/one", "/auth/password", "/auth/logout"]) {
      globalThis.fetch = async () => Response.json({ error: { code: "SESSION_EXPIRED", message: "Sign in again." } }, { status: 401 });
      await assert.rejects(api(path), RequestError);
    }
    assert.equal(events.length, 4);
    for (const path of ["/auth/login", "/auth/signup", "/auth/verify", "/auth/resend", "/auth/password/reset", "/session"]) {
      await assert.rejects(api(path), RequestError);
    }
    assert.equal(events.length, 4);
    globalThis.fetch = async () => Response.json({ error: { code: "OWNER_REQUIRED" } }, { status: 403 });
    await assert.rejects(api("/companies/one"), RequestError);
    assert.equal(events.length, 4);
    globalThis.fetch = async () => Response.json({ error: { code: "ACCOUNT_SUSPENDED", message: "This account is suspended." } }, { status: 403 });
    await assert.rejects(api("/orders/one"), RequestError);
    assert.equal(events.at(-1)?.code, "ACCOUNT_SUSPENDED");
    assert.equal(events.length, 5);
    globalThis.fetch = async () => new Response("not json", { status: 401 });
    await assert.rejects(api("/me"), RequestError);
    assert.equal(events.length, 6);
    globalThis.fetch = async () => Response.json(null, { status: 401 });
    await assert.rejects(api("/me"), RequestError);
    assert.equal(events.length, 7);
    globalThis.fetch = async () => Response.json({ error: { code: "SESSION_EXPIRED" } }, { status: 503 });
    await assert.rejects(api("/me"), RequestError);
    assert.equal(events.length, 7);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("raw download/upload failures also invalidate expired sessions", async () => {
  const previousFetch = globalThis.fetch;
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  let invalidations = 0;
  const target = new EventTarget();
  target.addEventListener(AUTH_INVALID_EVENT, () => invalidations++);
  Object.defineProperty(globalThis, "window", { configurable: true, value: target });
  try {
    globalThis.fetch = async () => Response.json({ error: { code: "SESSION_EXPIRED" } }, { status: 401 });
    await assert.rejects(downloadPrivate("/documents/one/download", "invoice.pdf"), RequestError);
    globalThis.fetch = async path => String(path).endsWith("/uploads")
      ? Response.json({ data: { id: "one" } })
      : Response.json({ error: { code: "ACCOUNT_SUSPENDED" } }, { status: 403 });
    await assert.rejects(uploadPrivateFile(new File(["sample-content"], "proof.pdf", { type: "application/pdf" }), "company", "verification"), RequestError);
    assert.equal(invalidations, 2);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("shell terminal invalidation rejects late reads and uses event-driven revalidation only", () => {
  const source = readFileSync("src/components/workspace/workspace.tsx", "utf8");
  assert.match(source, /window\.addEventListener\(AUTH_INVALID_EVENT, invalidate\)/);
  assert.match(source, /authInvalid\.current = true;\s*setMobile\(false\)/);
  assert.match(source, /failure\.status === 403 && failure\.code === "ACCOUNT_SUSPENDED"/);
  assert.match(source, /const session = useSessionProfile\(\)/);
  assert.doesNotMatch(source, /api<Profile>\("\/me"/);
  const provider = readFileSync("src/components/home/live.tsx", "utf8");
  assert.match(provider, /current\.current\?\.abort\(\); pending\.current = null/);
  assert.match(provider, /if \(controller\.signal\.aborted\) return null/);
  assert.match(provider, /window\.addEventListener\("focus", revalidate\)/);
  assert.match(provider, /document\.addEventListener\("visibilitychange", revalidate\)/);
  assert.match(provider, /window\.removeEventListener\("focus", revalidate\)/);
  assert.match(provider, /document\.removeEventListener\("visibilitychange", revalidate\)/);
  assert.doesNotMatch(source, /beforeunload|setInterval/);
});

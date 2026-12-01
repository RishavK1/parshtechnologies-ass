import assert from "node:assert/strict";
import test from "node:test";
import { api, RequestError } from "../src/components/workspace/api.ts";

test("stalled reads time out, abort their transport and never automatically retry", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0; let signal: AbortSignal | null = null;
  t.mock.method(globalThis, "fetch", (_path: string, init: RequestInit) => {
    calls++; signal = init.signal as AbortSignal;
    return new Promise(() => {});
  });
  const pending = api("/companies/example/verifications");
  const rejected = assert.rejects(pending, error => error instanceof RequestError && error.code === "REQUEST_TIMEOUT" && error.status === 0 && /retry loading/.test(error.message));
  t.mock.timers.tick(20_000); await rejected;
  assert.equal(calls, 1); assert.equal(signal!.aborted, true);
});
test("deadline also covers response body stalls and preserves uncertain write semantics", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: () => new Promise(() => {}) }));
  const pending = api("/orders/example/cancel", { method: "POST", body: {} });
  const rejected = assert.rejects(pending, error => error instanceof RequestError && error.status === 0 && /before repeating/.test(error.message));
  await Promise.resolve(); t.mock.timers.tick(20_000); await rejected;
});
test("successful browser reads finish normally before the deadline", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ data: { items: [] } }));
  assert.deepEqual(await api("/categories"), { items: [] });
});

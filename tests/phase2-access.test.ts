import { test } from "node:test";
import assert from "node:assert/strict";
import { browserOperationAllowed, publicBrowserOperation } from "../src/server/browser/access.ts";

test("browser transport exposes delivered Phase 2 operations, never provider/worker/admin backdoors", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  for (const [method, path] of [
    ["GET", "/products"], ["GET", `/products/${id}`], ["POST", "/pricing/preview"],
    ["POST", "/cart/items"], ["POST", "/direct-quotations"], ["POST", `/direct-quotations/${id}/accept`],
    ["POST", "/checkouts"], ["POST", `/checkouts/${id}/payment`], ["POST", "/payments/verify"],
    ["GET", "/rfqs"], ["POST", `/rfqs/${id}/offers`], ["POST", `/offers/${id}/accept`],
    ["GET", "/orders"], ["POST", `/orders/${id}/transitions`], ["POST", `/orders/${id}/documents`],
    ["GET", `/documents/${id}/download`], ["GET", "/admin/checkouts"], ["GET", `/admin/checkouts/${id}`],
    ["POST", `/admin/checkouts/${id}/credit-approval`], ["POST", `/admin/disputes/${id}/resolve`],
    ["GET", "/admin/users"], ["POST", "/admin/categories"], ["GET", "/supplier/reports/overview"], ["GET", "/admin/notifications"],
    ["POST", `/admin/settlements/${id}/confirm-demo`],
  ]) assert.equal(browserOperationAllowed(method, path), true, method + " " + path);
  for (const [method, path] of [
    ["POST", "/internal/jobs/run"], ["POST", "/webhooks/razorpay"],
    ["DELETE", "/products"], ["POST", "/auth/refresh"],
    ["GET", "/https://outside.invalid"], ["POST", "/session/extra"],
  ]) assert.equal(browserOperationAllowed(method, path), false, method + " " + path);
});

test("anonymous browser reads remain limited to genuinely public discovery contracts", () => {
  assert.equal(publicBrowserOperation("GET", "/products"), true);
  assert.equal(publicBrowserOperation("POST", "/pricing/preview"), true);
  assert.equal(publicBrowserOperation("GET", "/files/asset/download"), true, "Public-file policy is still enforced by the existing backend");
  for (const path of ["/me", "/orders", "/cart", "/supplier/products", "/admin/checkouts", "/documents/private/download"]) {
    assert.equal(publicBrowserOperation("GET", path), false, path);
  }
  assert.equal(publicBrowserOperation("POST", "/products"), false);
});

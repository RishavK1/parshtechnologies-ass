import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const source = (file: string) => readFile(new URL(`../src/components/${file}`, import.meta.url), "utf8");

test("auth callback states retain credential scrubbing, session gates and safe recovery actions", async () => {
  const text = await source("workspace/auth-screen.tsx");
  assert.match(text, /history\.replaceState\(null, "", location\.pathname\)/);
  assert.match(text, /if \(started\.current\) return/);
  assert.match(text, /if \(entryMode && session\.state === "authenticated"/);
  assert.match(text, /await api\("\/me"\); setLinkReady\(true\)/);
  assert.match(text, /setMode\("reset-password"\); setLinkReady\(true\)/);
  for (const state of ["Email confirmed.", "Password updated.", "This link can’t be used.", "We couldn’t check your link.", "Checking your secure email link…"]) assert.ok(text.includes(state), state);
  assert.match(text, /recoveryFlow \? "\/forgot-password" : "\/verify-email"/);
  assert.doesNotMatch(text, /setError\(message\(err\)\)|JSON\.stringify|<pre|localStorage|sessionStorage/);
});

test("payment result panels distinguish confirmed orders, funding, pending, failure and recovery", async () => {
  const text = await source("phase2/trade/checkouts.tsx");
  const functionSource = text.slice(text.indexOf("function FundingState("));
  const compiled = ts.transpileModule(functionSource, { compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const FundingState = new Function("React", "Icon", `${compiled}; return FundingState;`)(React, () => null);
  const render = (state: string, paymentState?: string, orderId?: string) => renderToStaticMarkup(React.createElement(FundingState, { row: { state, funding: "gateway", payment_state: paymentState, order_id: orderId } }));
  assert.match(render("confirmed", "captured", "order"), /Your order is confirmed/);
  assert.match(render("confirmed", "captured"), /Funding confirmed. Recovering your order/);
  for (const state of ["authorized", "captured"]) {
    const markup = render("pending", state);
    assert.match(markup, /Order confirmation is pending/);
    assert.match(markup, /Do not pay again/);
    assert.doesNotMatch(markup, /Your order is confirmed/);
  }
  assert.match(render("pending", "failed"), /Payment attempt failed/);
  assert.match(render("pending", "created"), /Payment outcome not confirmed/);
  assert.match(render("expired"), /This checkout has expired/);
  assert.match(render("cancelled"), /Checkout cancelled/);
  assert.match(render("reconciliation"), /Payment needs a review/);
  assert.match(render("pending"), /Checkout is awaiting funding/);
  assert.match(render("pending"), /Test mode only. No live charge or automatic refund/);
});

test("payment UI preserves same-callback verification, guards and server-authoritative order links", async () => {
  const text = await source("phase2/trade/checkouts.tsx");
  assert.match(text, /row\.state === "confirmed" && row\.order_id && <WorkspaceLink/);
  assert.match(text, /await command\("\/payments\/verify", \{ checkout_id: id, order_id: result\.razorpay_order_id, payment_id: result\.razorpay_payment_id, signature: result\.razorpay_signature \}\)/);
  assert.match(text, /if \(!canOpenGateway\(fresh\)\) throw/);
  assert.match(text, /if \(callbackRef\.current\) throw/);
  assert.match(text, /await verify\(callback\)/);
  assert.match(text, /Checking your payment/);
  assert.match(text, /Checkout status unavailable/);
  assert.doesNotMatch(text, /<pre|JSON\.stringify|alert\(/);
});

test("callback action rows wrap with a 12px token gap and 44px mobile targets", async () => {
  for (const file of ["workspace/auth-results.css", "phase2/trade/trade.css"]) {
    const css = await source(file);
    assert.match(css, /(?:auth-result-actions|p2-result-actions) \{[^}]*flex-wrap: wrap;[^}]*gap: var\(--space-3\)/);
    assert.match(css, /@media \(max-width: 480px\)/);
    assert.match(css, /(?:auth-result-actions|p2-result-actions) \.button \{[^}]*width: 100%; min-height: 44px/);
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|text-decoration: underline/i);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { canOpenGateway, isRazorpayTestIntent } from "../src/components/phase2/trade/payment-safety.ts";

test("gateway funding never retries an unresolved or already-funded payment", () => {
  const initial = { state: "pending", funding: "none" };
  assert.equal(canOpenGateway(initial), true);
  for (const state of ["pending", "authorized", "captured"]) {
    assert.equal(canOpenGateway({ ...initial, payment: { state } }), false);
    assert.equal(canOpenGateway({ ...initial, payment_state: state }), false);
  }
  assert.equal(canOpenGateway({ ...initial, payment: { state: "failed" } }), true);
  for (const state of ["", "unknown", "initiating"]) {
    assert.equal(canOpenGateway({ ...initial, payment: { state } }), false);
    assert.equal(canOpenGateway({ ...initial, payment_state: state }), false);
  }
  assert.equal(canOpenGateway({ ...initial, payment_state: "failed", payment: { state: "captured" } }), false);
  for (const state of ["expired", "cancelled", "confirmed", "reconciliation"]) {
    assert.equal(canOpenGateway({ ...initial, state }), false);
  }
  for (const funding of ["gateway", "bank_transfer", "credit", "no_payment_required"]) {
    assert.equal(canOpenGateway({ ...initial, funding }), false);
  }
  assert.equal(canOpenGateway({ ...initial, transfer_reference: "DEMO-123" }), false);
});

test("checkout refuses live, local, incomplete and unexpected gateway identities", () => {
  const intent = { mode: "razorpay", key_id: "rzp_test_ABC123", provider_order_id: "order_ABC123", currency: "INR" };
  assert.equal(isRazorpayTestIntent(intent), true);
  assert.equal(isRazorpayTestIntent({ ...intent, key_id: "rzp_live_ABC123" }), false);
  assert.equal(isRazorpayTestIntent({ ...intent, mode: "local-test" }), false);
  assert.equal(isRazorpayTestIntent({ ...intent, provider_order_id: "pending_123" }), false);
  assert.equal(isRazorpayTestIntent({ ...intent, currency: "USD" }), false);
  assert.equal(isRazorpayTestIntent({}), false);
});

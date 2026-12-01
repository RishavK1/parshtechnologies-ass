import { test } from "node:test";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { phaseTwoApp } from "./phase-two-helpers.ts";
import { access } from "./helpers.ts";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";
import { createLocalPaymentProvider } from "../src/server/payments/provider.ts";

test("real-provider uncertain creation never issues a second POST, and receipt recovery reuses the saved order", async () => {
  const fixture = phaseTwoApp();
  let posts = 0;
  let visible = false;
  const recoveredOrder = `order_${randomUUID().replaceAll("-", "")}`;
  const local = createLocalPaymentProvider("s".repeat(48));
  const app = createApp({ ...readConfig(), paymentProvider: {
    ...local, kind: "razorpay",
    createOrder: async () => { posts++; throw new Error("Response lost"); },
    findOrder: async () => visible ? { id: recoveredOrder } : null,
  } });
  try {
    const row = await fixture.buy(await fixture.product());
    async function start() {
      const r = await app.handle(new Request(`http://localhost/api/v1/checkouts/${row.id}/payment`, {
        method: "POST", headers: { authorization: `Bearer ${access.tokens.buyer}` },
      }));
      return { status: r.status, payload: await r.json() };
    }
    assert.equal((await start()).status, 503);
    const uncertain = await start();
    assert.equal(uncertain.status, 409);
    assert.equal(uncertain.payload.error.code, "PAYMENT_INITIATION_UNCERTAIN");
    assert.equal(posts, 1);
    visible = true;
    const recovered = await start();
    assert.equal(recovered.status, 200, JSON.stringify(recovered.payload));
    assert.equal(recovered.payload.data.provider_order_id, recoveredOrder);
    assert.equal((await start()).payload.data.provider_order_id, recoveredOrder);
    assert.equal(posts, 1);
  } finally { await app.close(); await fixture.close(); }
});

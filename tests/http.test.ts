import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { access, ownerDb } from "./helpers.ts";

test("real Next.js HTTP server serves public, buyer, supplier and admin API journeys", { timeout: 60000 }, async () => {
  const temporary = createServer();
  temporary.listen(0, "127.0.0.1");
  await once(temporary, "listening");
  const port = (temporary.address() as { port: number }).port;
  await new Promise<void>(resolve => temporary.close(() => resolve()));
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Next.js did not become ready: ${output}`)), 30000);
      const onData = (chunk: Buffer) => {
        output = (output + chunk.toString()).slice(-10000);
        if (output.includes("Ready in")) { clearTimeout(timeout); resolve(); }
      };
      child.stdout.on("data", onData);
      child.stderr.on("data", onData);
      child.once("error", error => { clearTimeout(timeout); reject(error); });
      child.once("exit", code => { clearTimeout(timeout); reject(new Error(`Next.js exited (${code}): ${output}`)); });
    });
    async function call(path: string, actor?: string, body?: unknown, method?: string) {
      const response = await fetch(`http://127.0.0.1:${port}/api/v1${path}`, {
        method: method ?? (body === undefined ? "GET" : "POST"),
        headers: {
          ...(actor ? { authorization: `Bearer ${access.tokens[actor]}` } : {}),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
          "idempotency-key": randomUUID(),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, payload: await response.json(), cache: response.headers.get("cache-control") };
    }
    assert.equal((await call("/health")).status, 200);
    const categories = await call("/categories");
    assert.equal(categories.status, 200);
    assert.ok(categories.payload.data.length >= 6);
    assert.equal(categories.cache, "no-store");
    assert.equal((await call("/me", "buyer")).payload.data.id, access.ids.buyer);
    assert.equal((await call(`/supplier/products?company_id=${access.companies.supplier}`, "supplier")).status, 200);
    assert.equal((await call("/admin/users", "buyer")).status, 403);
    assert.equal((await call("/admin/users", "admin")).status, 200);
    const price = await call("/pricing/preview", "buyer", {
      product_id: access.products.supplier, quantity: "500", configuration: { material: "kraft", size: "small" },
    });
    assert.equal(price.status, 200, JSON.stringify(price));
    assert.equal(price.payload.data.unit_price, "9.0000");
    assert.equal(price.payload.data.total, "5310.00");
    assert.equal(price.payload.data.commission, undefined);
    // Exercise the commerce purchase gate over a real TCP/Next.js request, without
    // introducing a browser-accessible fake payment-success endpoint.
    const category = await call(`/categories/${access.categories.packaging}`);
    const product = await call("/supplier/products", "supplier", {
      supplier_id: access.companies.supplier, category_id: access.categories.packaging,
      schema_id: category.payload.data.schema.id, sku: `HTTP-${randomUUID()}`, name: "HTTP purchase fixture",
      tax_bps: 0, inventory_mode: "none", allowed_options: { material: ["kraft"], size: ["small"] },
    });
    assert.equal(product.status, 200);
    const productId = product.payload.data.id;
    assert.equal((await call(`/supplier/products/${productId}/tiers`, "supplier",
      { tiers: [{ min_quantity: "100", unit_price: "1" }] }, "PUT")).status, 200);
    assert.equal((await call(`/supplier/products/${productId}/publish`, "supplier", undefined, "POST")).status, 200);
    const address = await call(`/companies/${access.companies.buyer}/addresses`, "buyer", {
      label: "HTTP warehouse", line1: "1 Test Road", city: "Pune", region: "Maharashtra", postal_code: "411001",
    });
    const quotation = await call("/direct-quotations", "buyer", { buyer_id: access.companies.buyer,
      items: [{ product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" } }] });
    assert.equal(quotation.status, 200, JSON.stringify(quotation));
    const acceptance = await call(`/direct-quotations/${quotation.payload.data.quotations[0].id}/accept`, "buyer", undefined, "POST");
    assert.equal(acceptance.status, 200);
    const checked = await call("/checkouts", "buyer", { acceptance_id: acceptance.payload.data.id, address_id: address.payload.data.id });
    assert.equal(checked.status, 200, JSON.stringify(checked));
    const credit = await call(`/admin/checkouts/${checked.payload.data.id}/credit-approval`, "admin", {
      amount: checked.payload.data.snapshot.total, evidence: "Real HTTP test of demo credit gate",
    });
    assert.equal(credit.status, 200, JSON.stringify(credit));
    assert.equal(credit.payload.data.state, "confirmed");
    assert.equal((await call(`/orders/${credit.payload.data.order_id}`, "buyer")).status, 200);
    const rfq = await call("/rfqs", "buyer", { buyer_id: access.companies.buyer, supplier_id: access.companies.supplier,
      specs: "HTTP negotiated purchase", deadline: new Date(Date.now() + 86400000).toISOString(),
      items: [{ product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" } }] });
    assert.equal(rfq.status, 200);
    assert.equal((await call(`/rfqs/${rfq.payload.data.id}/submit`, "buyer", undefined, "POST")).status, 200);
    const offer = await call(`/rfqs/${rfq.payload.data.id}/offers`, "supplier", { message: "HTTP negotiated offer",
      items: [{ product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" }, unit_price: "0.90" }] });
    assert.equal(offer.status, 200, JSON.stringify(offer));
    const approved = await call(`/offers/${offer.payload.data.id}/accept`, "buyer", undefined, "POST");
    const negotiated = await call("/checkouts", "buyer", { acceptance_id: approved.payload.data.id, address_id: address.payload.data.id });
    assert.equal(negotiated.status, 200);
    assert.equal(negotiated.payload.data.snapshot.total, "90.00");
    const negotiatedCredit = await call(`/admin/checkouts/${negotiated.payload.data.id}/credit-approval`, "admin", {
      amount: "90.00", evidence: "HTTP negotiated demo credit",
    });
    assert.equal(negotiatedCredit.status, 200);
    const invoice = await call(`/orders/${negotiatedCredit.payload.data.order_id}/documents`, "buyer", { type: "invoice" });
    assert.equal(invoice.status, 200, JSON.stringify(invoice));
    const owner = ownerDb(); await owner.connect();
    try {
      await owner.query("UPDATE market.background_jobs SET run_at='1900-01-01' WHERE entity_id=$1", [invoice.payload.data.id]);
    } finally { await owner.end(); }
    assert.ok(process.env.JOBS_WORKER_SECRET, "Seed a local worker secret before HTTP tests.");
    const workerResponse = await fetch(`http://127.0.0.1:${port}/api/v1/internal/jobs/run`, {
      method: "POST", headers: { "content-type": "application/json", "x-worker-secret": process.env.JOBS_WORKER_SECRET! },
      body: '{"limit":1}',
    });
    assert.equal(workerResponse.status, 200, await workerResponse.clone().text());
    const pdf = await fetch(`http://127.0.0.1:${port}/api/v1/documents/${invoice.payload.data.id}/download`, {
      headers: { authorization: `Bearer ${access.tokens.buyer}` },
    });
    assert.equal(pdf.status, 200, await pdf.clone().text());
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), "%PDF-");
  } finally {
    const exited = once(child, "exit");
    child.kill("SIGTERM");
    await exited;
  }
});

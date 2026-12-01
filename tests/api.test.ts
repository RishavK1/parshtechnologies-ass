import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, request, testApp } from "./helpers.ts";
import { routes } from "../src/server/app.ts";

const app = testApp();
const run = randomUUID().slice(0, 8);
let companyId: string;
let memberId: string;
let addressId: string;
let categoryId: string;
let schemaId: string;
let productId: string;
let fileId: string;
let verificationId: string;

before(async () => {
  const company = await request(app, "POST", "/companies", "buyer", { kind: "buyer", name: `Test buyer ${run}` });
  assert.equal(company.status, 200, JSON.stringify(company));
  companyId = company.data.id;
  const category = await request(app, "POST", "/admin/categories", "admin", {
    name: `Test category ${run}`, slug: `test-${run}`,
    definitions: { material: { label: "Material", required: true, values: ["kraft", "plastic"] }, size: { label: "Size", required: true, values: ["small", "large"] } },
    rules: { moq: "100", pack_size: "10", lead_time_days: 3, required_compliance: [] },
  });
  assert.equal(category.status, 200, JSON.stringify(category));
  categoryId = category.data.id;
  const details = await request(app, "GET", `/categories/${categoryId}`);
  schemaId = details.data.schema.id;
  const product = await request(app, "POST", "/supplier/products", "supplier", {
    supplier_id: access.companies.supplier, category_id: categoryId, schema_id: schemaId,
    name: `Test boxes ${run}`, sku: `TEST-${run}`, tax_bps: 1800, inventory_mode: "product",
    allowed_options: { material: ["kraft", "plastic"], size: ["small", "large"] },
    excluded_combinations: [{ material: "plastic", size: "large" }],
    option_adjustments: { size: { large: "1" } },
  });
  assert.equal(product.status, 200, JSON.stringify(product));
  productId = product.data.id;
});
after(async () => app.close());

test("liveness and database readiness", async () => {
  assert.equal((await request(app, "GET", "/health")).data.status, "ok");
  assert.equal((await request(app, "GET", "/ready")).data.status, "ready");
});
test("unknown route, method, invalid UUID and duplicate query have safe errors", async () => {
  assert.equal((await request(app, "GET", "/missing")).status, 404);
  assert.equal((await request(app, "DELETE", "/me", "buyer")).status, 405);
  assert.equal((await request(app, "GET", "/products/not-a-uuid")).status, 422);
  assert.equal((await request(app, "GET", "/products?page=1&page=2")).status, 400);
});
test("identity requires a valid opaque token, never role headers", async () => {
  assert.equal((await request(app, "GET", "/me")).status, 401);
  const response = await app.handle(new Request("http://localhost/api/v1/admin/users", { headers: { "x-user-id": access.ids.admin, "x-role": "admin" } }));
  assert.equal(response.status, 401);
  const invalid = await app.handle(new Request("http://localhost/api/v1/me", { headers: { authorization: `Bearer ${"a".repeat(43)}` } }));
  assert.equal(invalid.status, 401);
});
test("current profile, patch and mass-assignment protection", async () => {
  const profile = await request(app, "GET", "/me", "buyer");
  assert.equal(profile.data.id, access.ids.buyer);
  assert.equal(profile.data.is_admin, false);
  const changed = await request(app, "PATCH", "/me", "buyer", { display_name: "Demo buyer" });
  assert.equal(changed.status, 200);
  assert.equal((await request(app, "PATCH", "/me", "buyer", { is_admin: true, display_name: "x" })).status, 422);
});
test("cross-company access and member mutation blocked", async () => {
  assert.equal((await request(app, "GET", `/companies/${access.companies.otherBuyer}`, "buyer")).status, 404);
  assert.equal((await request(app, "PATCH", `/companies/${access.companies.buyer}`, "member", { name: "Not allowed" })).status, 403);
});
test("company update, membership, approvers and last-owner protection", async () => {
  const updated = await request(app, "PATCH", `/companies/${companyId}`, "buyer", { name: `Renamed ${run}`, tax_display: "inclusive" });
  assert.equal(updated.data.tax_display, "inclusive");
  const created = await request(app, "POST", `/companies/${companyId}/members`, "buyer", { user_id: access.ids.member, role: "member" });
  assert.equal(created.status, 200, JSON.stringify(created));
  memberId = created.data.id;
  const members = await request(app, "GET", `/companies/${companyId}/members`, "buyer");
  assert.equal(members.data.total, 2);
  const owner = members.data.items.find((member: { role: string }) => member.role === "owner");
  assert.equal((await request(app, "PATCH", `/companies/${companyId}/members/${owner.id}`, "buyer", { role: "member" })).error.code, "LAST_OWNER");
  assert.equal((await request(app, "DELETE", `/companies/${companyId}/members/${owner.id}`, "buyer")).error.code, "LAST_OWNER");
  const approver = await request(app, "POST", `/companies/${companyId}/approvers`, "buyer", { member_id: memberId });
  assert.equal(approver.status, 200, JSON.stringify(approver));
  assert.equal((await request(app, "GET", `/companies/${companyId}/approvers`, "buyer")).data.total, 1);
  assert.equal((await request(app, "DELETE", `/companies/${companyId}/approvers/${approver.data.id}`, "buyer")).status, 200);
  const otherMember = (await request(app, "GET", `/companies/${access.companies.otherBuyer}/members`, "otherBuyer")).data.items[0];
  assert.equal((await request(app, "POST", `/companies/${companyId}/approvers`, "buyer", { member_id: otherMember.id })).status, 409);
  assert.equal((await request(app, "PATCH", `/companies/${companyId}/members/${memberId}`, "buyer", { role: "owner" })).status, 200);
  assert.equal((await request(app, "DELETE", `/companies/${companyId}/members/${memberId}`, "buyer")).status, 200);
});
test("addresses validate, update and archive without cross-company access", async () => {
  const body = { label: "Warehouse", line1: "1 Demo Road", city: "Pune", region: "Maharashtra", postal_code: "411001" };
  const created = await request(app, "POST", `/companies/${companyId}/addresses`, "buyer", body);
  assert.equal(created.status, 200);
  addressId = created.data.id;
  assert.equal((await request(app, "GET", `/companies/${companyId}/addresses/${addressId}`, "buyer")).data.city, "Pune");
  assert.equal((await request(app, "GET", `/companies/${companyId}/addresses`, "buyer")).data.total, 1);
  assert.equal((await request(app, "PATCH", `/companies/${companyId}/addresses/${addressId}`, "buyer", { label: "Main warehouse" })).data.label, "Main warehouse");
  assert.equal((await request(app, "GET", `/companies/${companyId}/addresses/${addressId}`, "otherBuyer")).status, 404);
  assert.equal((await request(app, "DELETE", `/companies/${companyId}/addresses/${addressId}`, "buyer")).status, 200);
  assert.equal((await request(app, "GET", `/companies/${companyId}/addresses/${addressId}`, "buyer")).status, 404);
});
test("JSON and content-type failures are explicit", async () => {
  const headers = { authorization: `Bearer ${access.tokens.buyer}`, "content-type": "application/json" };
  const malformed = await app.handle(new Request("http://localhost/api/v1/companies", { method: "POST", headers, body: "{" }));
  assert.equal(malformed.status, 400);
  const wrongType = await app.handle(new Request("http://localhost/api/v1/companies", { method: "POST", headers: { ...headers, "content-type": "text/plain" }, body: "{}" }));
  assert.equal(wrongType.status, 415);
  const large = await app.handle(new Request("http://localhost/api/v1/companies", { method: "POST", headers, body: JSON.stringify({ name: "a".repeat(270000) }) }));
  assert.equal(large.status, 413);
});
test("public categories and supplier showcase", async () => {
  assert.ok((await request(app, "GET", "/categories")).data.length >= 6);
  const suppliers = await request(app, "GET", `/suppliers?category_id=${access.categories.packaging}`);
  assert.ok(suppliers.data.items.some((supplier: { company_id: string }) => supplier.company_id === access.companies.supplier));
  assert.equal((await request(app, "GET", `/suppliers/${access.companies.unverifiedSupplier}`)).status, 404);
  assert.equal((await request(app, "GET", `/suppliers/${access.companies.supplier}`)).status, 200);
  const profile = await request(app, "GET", `/supplier/profile?company_id=${access.companies.supplier}`, "supplier");
  assert.equal(profile.status, 200);
  assert.equal((await request(app, "PATCH", `/supplier/profile?company_id=${access.companies.supplier}`, "supplier", {
    public_name: "Demo supplier", description: "Verified demo business", category_ids: [access.categories.packaging],
  })).status, 200);
});
test("catalogue filters and pagination are bounded", async () => {
  const products = await request(app, "GET", `/products?category_id=${access.categories.packaging}&q=boxes&limit=1`);
  assert.equal(products.status, 200);
  assert.equal(products.data.items.length, 1);
  assert.ok(products.data.total >= 2);
  assert.equal((await request(app, "GET", "/products?limit=101")).status, 422);
  assert.equal((await request(app, "GET", "/products?attributes=bad")).status, 400);
  const query = encodeURIComponent(JSON.stringify({ material: "unknown" }));
  assert.equal((await request(app, "GET", `/products?attributes=${query}`)).data.total, 0);
});
test("supplier cannot access competitor pricing/private product or modify ownership", async () => {
  assert.equal((await request(app, "GET", `/supplier/products/${access.products.otherSupplier}`, "supplier")).status, 404);
  assert.equal((await request(app, "GET", `/products/${access.products.otherSupplier}`, "supplier")).status, 404);
  assert.equal((await request(app, "PATCH", `/supplier/products/${productId}`, "supplier", { supplier_id: access.companies.otherSupplier })).status, 422);
  assert.equal((await request(app, "GET", `/supplier/products?company_id=${access.companies.supplier}`, "supplier")).status, 200);
});
test("publication requires complete valid tiers", async () => {
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).error.code, "MISSING_PRICE");
  const duplicate = await request(app, "PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "100.0", unit_price: "9" }],
  });
  assert.equal(duplicate.error.code, "DUPLICATE_TIER");
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "500", unit_price: "11" }],
  })).error.code, "INVALID_DISCOUNT");
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "500", unit_price: "9" }],
  })).error.code, "MISSING_PRICE");
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "100", unit_price: "10" }, { min_quantity: "500", unit_price: "9" }],
  })).status, 200);
  assert.equal((await request(app, "GET", `/supplier/products/${productId}/tiers`, "supplier")).data.length, 2);
  const publish = await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier");
  assert.equal(publish.status, 200, JSON.stringify(publish));
  assert.equal((await request(app, "GET", `/products/${productId}`)).data.state, undefined);
});
test("unapproved supplier can draft but cannot publish", async () => {
  const draft = await request(app, "POST", "/supplier/products", "unverifiedSupplier", {
    supplier_id: access.companies.unverifiedSupplier, category_id: categoryId, schema_id: schemaId,
    sku: `UNVERIFIED-${run}`, name: "Unverified draft", tax_bps: 0,
    allowed_options: { material: ["kraft"], size: ["small"] },
  });
  assert.equal(draft.status, 200, JSON.stringify(draft));
  assert.equal((await request(app, "POST", `/supplier/products/${draft.data.id}/publish`, "unverifiedSupplier")).error.code, "VERIFICATION_REQUIRED");
});
test("live pricing and configuration failures; private financial fields excluded", async () => {
  const base = { product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" } };
  const price = await request(app, "POST", "/pricing/preview", "buyer", base);
  assert.equal(price.status, 200, JSON.stringify(price));
  assert.equal(price.data.total, "1180.00");
  assert.equal(price.data.commission, undefined);
  const inclusiveDisplay = await request(app, "POST", "/pricing/preview", "buyer", { ...base, buyer_company_id: companyId });
  assert.equal(inclusiveDisplay.data.tax_display, "inclusive");
  assert.equal(inclusiveDisplay.data.display_unit_price, "11.8000");
  const ownPrice = await request(app, "POST", "/pricing/preview", "supplier", base);
  assert.equal(ownPrice.data.commission, "100.00");
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", { ...base, quantity: "90" })).error.code, "BELOW_MOQ");
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", { ...base, quantity: "101" })).error.code, "PACK_MULTIPLE");
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", { ...base, configuration: { material: "plastic", size: "large" } })).error.code, "INVALID_COMBINATION");
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", { ...base, configuration: {} })).error.code, "MISSING_ATTRIBUTE");
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", { ...base, configuration: { material: "kraft", size: "large" } })).data.total, "1298.00");
});
test("stock adjustments prevent negative stock and conflicting retries", async () => {
  const adjustment = { delta: "100", reason: "Initial test stock", request_key: `initial-${run}` };
  const first = await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", adjustment);
  assert.equal(first.status, 200, JSON.stringify(first));
  assert.equal(first.data.balance.quantity, "100.0000");
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", adjustment)).data.replayed, true);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", { ...adjustment, delta: "101" })).error.code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", { delta: "-101", reason: "Invalid stock", request_key: `negative-${run}` })).error.code, "INSUFFICIENT_STOCK");
  const concurrent = await Promise.all([1, 2].map(index => request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", {
    delta: "-60", reason: "Concurrent removal", request_key: `concurrent-${run}-${index}`,
  })));
  assert.deepEqual(concurrent.map(result => result.status).sort(), [200, 409]);
  const stock = await request(app, "GET", `/supplier/products/${productId}/inventory`, "supplier");
  assert.equal(stock.data.items[0].quantity, "40.0000");
  assert.equal((await request(app, "PATCH", `/supplier/products/${productId}`, "supplier", { inventory_mode: "none" })).error.code, "STOCK_CONFIGURATION_CONFLICT");
});
test("file upload, confirmation, verification and review lifecycle", async () => {
  const bytes = Buffer.from("%PDF-1.7 demo document\n%%EOF\n");
  const file = await request(app, "POST", "/files/uploads", "buyer", { company_id: companyId, filename: "business.pdf", purpose: "verification", mime_type: "application/pdf", size: bytes.length });
  assert.equal(file.status, 200, JSON.stringify(file));
  fileId = file.data.id;
  assert.equal((await request(app, "POST", `/files/${fileId}/confirm`, "buyer")).error.code, "FILE_NOT_UPLOADED");
  const upload = await app.handle(new Request(`http://localhost/api/v1/files/${fileId}/content`, { method: "PUT",
    headers: { authorization: `Bearer ${access.tokens.buyer}`, "content-type": "application/pdf" }, body: bytes }));
  assert.equal(upload.status, 200, await upload.text());
  assert.equal((await request(app, "POST", `/files/${fileId}/confirm`, "buyer")).status, 200);
  assert.equal((await request(app, "POST", `/files/${fileId}/confirm`, "buyer")).status, 200);
  const download = await app.handle(new Request(`http://localhost/api/v1/files/${fileId}/download`, { headers: { authorization: `Bearer ${access.tokens.buyer}` } }));
  assert.equal(download.status, 200);
  assert.equal(Buffer.from(await download.arrayBuffer()).toString(), bytes.toString());
  assert.equal((await request(app, "GET", `/files/${fileId}/download`, "otherBuyer")).status, 404);
  const verification = await request(app, "POST", `/companies/${companyId}/verifications`, "buyer", { file_ids: [fileId] });
  assert.equal(verification.status, 200, JSON.stringify(verification));
  verificationId = verification.data.id;
  assert.equal((await request(app, "DELETE", `/files/${fileId}`, "buyer")).error.code, "FILE_IN_USE");
  assert.equal((await request(app, "POST", `/companies/${companyId}/verifications`, "buyer", { file_ids: [fileId] })).error.code, "VERIFICATION_STATE");
  assert.equal((await request(app, "GET", `/companies/${companyId}/verifications`, "buyer")).data.total, 1);
  assert.equal((await request(app, "GET", "/admin/verifications?state=pending", "admin")).status, 200);
  const evidence = await request(app, "GET", `/admin/verifications/${verificationId}`, "admin");
  assert.equal(evidence.status, 200);
  assert.equal(evidence.data.files[0].id, fileId);
  assert.equal(evidence.data.files[0].filename, "business.pdf");
  assert.equal(evidence.data.files[0].storage_path, undefined);
  assert.equal((await request(app, "GET", `/admin/verifications/${verificationId}`, "buyer")).status, 403);
  const ownEvidence = await request(app, "GET", `/companies/${companyId}/verifications/${verificationId}`, "buyer");
  assert.equal(ownEvidence.status, 200);
  assert.equal(ownEvidence.data.files[0].id, fileId);
  assert.equal((await request(app, "GET", `/companies/${access.companies.supplier}/verifications/${verificationId}`, "supplier")).status, 404);
  assert.equal((await request(app, "POST", `/admin/verifications/${verificationId}/decision`, "buyer", { decision: "approved", note: "No access" })).status, 403);
  assert.equal((await request(app, "POST", `/admin/verifications/${verificationId}/decision`, "admin", { decision: "changes_requested", note: "Please update the document" })).status, 200);
  assert.equal((await request(app, "POST", `/admin/verifications/${verificationId}/decision`, "admin", { decision: "approved", note: "Duplicate review" })).error.code, "ALREADY_REVIEWED");
  const resubmitted = await request(app, "POST", `/companies/${companyId}/verifications`, "buyer", { file_ids: [fileId] });
  assert.equal(resubmitted.status, 200);
  assert.equal((await request(app, "POST", `/admin/verifications/${resubmitted.data.id}/decision`, "admin", { decision: "approved", note: "Reviewed demo business" })).status, 200);
});
test("upload path, MIME mismatch and cross-company document input rejected", async () => {
  assert.equal((await request(app, "POST", "/files/uploads", "buyer", { company_id: companyId, filename: "../private.pdf", purpose: "verification", mime_type: "application/pdf", size: 20 })).status, 422);
  assert.equal((await request(app, "POST", `/companies/${access.companies.unverifiedBuyer}/verifications`, "unverifiedBuyer", { file_ids: [fileId] })).error.code, "INVALID_DOCUMENTS");
  const unused = await request(app, "POST", "/files/uploads", "buyer", { company_id: companyId, filename: "unused.pdf", purpose: "verification", mime_type: "application/pdf", size: 20 });
  const bad = await app.handle(new Request(`http://localhost/api/v1/files/${unused.data.id}/content`, { method: "PUT", headers: {
    authorization: `Bearer ${access.tokens.buyer}`, "content-type": "application/pdf",
  }, body: Buffer.alloc(20) }));
  assert.equal(bad.status, 422);
  assert.equal((await request(app, "DELETE", `/files/${unused.data.id}`, "buyer")).status, 200);
});
test("schema versioning, revalidation and category rules", async () => {
  const next = await request(app, "POST", `/admin/categories/${categoryId}/schemas`, "admin", {
    definitions: { material: { label: "Material", required: true, values: ["kraft", "plastic"] }, size: { label: "Size", required: true, values: ["small", "large"] } },
  });
  assert.equal(next.data.version, 2);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).error.code, "STALE_SCHEMA");
  assert.equal((await request(app, "PATCH", `/supplier/products/${productId}`, "supplier", { schema_id: next.data.id })).status, 200);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).status, 200);
  assert.equal((await request(app, "PUT", `/admin/categories/${categoryId}/rules`, "admin", { moq: "100", pack_size: "10", lead_time_days: 5, required_compliance: [] })).status, 200);
  assert.equal((await request(app, "PATCH", `/admin/categories/${categoryId}`, "admin", { name: `Updated category ${run}` })).status, 200);
});
test("commission scope precedence, overlap and immutable rate updates", async () => {
  const rule = await request(app, "POST", "/admin/commission-rules", "admin", {
    category_id: categoryId, rate_bps: 500, starts_at: "2026-01-01T00:00:00Z",
  });
  assert.equal(rule.status, 200, JSON.stringify(rule));
  assert.equal((await request(app, "POST", "/admin/commission-rules", "admin", {
    category_id: categoryId, rate_bps: 600, starts_at: "2026-02-01T00:00:00Z",
  })).error.code, "COMMISSION_OVERLAP");
  const price = await request(app, "POST", "/pricing/preview", "supplier", {
    product_id: productId, quantity: "100", configuration: { material: "kraft", size: "small" },
  });
  assert.equal(price.data.commission, "50.00");
  assert.equal((await request(app, "PATCH", `/admin/commission-rules/${rule.data.id}`, "admin", { rate_bps: 700 })).status, 422);
  assert.equal((await request(app, "PATCH", `/admin/commission-rules/${rule.data.id}`, "admin", { ends_at: "2099-01-01T00:00:00Z" })).status, 200);
  assert.equal((await request(app, "GET", "/admin/commission-rules", "admin")).status, 200);
});
test("admin controls suspension, self-protection, audit and archive visibility", async () => {
  assert.equal((await request(app, "GET", "/admin/users", "buyer")).status, 403);
  assert.equal((await request(app, "GET", "/admin/users", "admin")).status, 200);
  assert.equal((await request(app, "GET", "/admin/companies", "admin")).status, 200);
  assert.equal((await request(app, "PATCH", `/admin/users/${access.ids.admin}/status`, "admin", { status: "suspended" })).error.code, "SELF_SUSPENSION");
  assert.equal((await request(app, "PATCH", `/admin/users/${access.ids.member}/status`, "admin", { status: "suspended" })).status, 200);
  assert.equal((await request(app, "GET", "/me", "member")).error.code, "ACCOUNT_SUSPENDED");
  assert.equal((await request(app, "PATCH", `/admin/users/${access.ids.member}/status`, "admin", { status: "active" })).status, 200);
  assert.equal((await request(app, "PATCH", `/admin/companies/${companyId}/status`, "admin", { status: "suspended" })).status, 200);
  assert.equal((await request(app, "GET", `/companies/${companyId}`, "buyer")).error.code, "COMPANY_SUSPENDED");
  assert.equal((await request(app, "PATCH", `/admin/companies/${companyId}/status`, "admin", { status: "active" })).status, 200);
  assert.ok((await request(app, "GET", "/admin/audit-events", "admin")).data.total > 0);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/archive`, "supplier")).status, 200);
  assert.equal((await request(app, "GET", `/products/${productId}`)).status, 404);
  assert.equal((await request(app, "GET", `/supplier/products/${productId}`, "supplier")).status, 200);
});
test("every non-public operation rejects an anonymous request without mutation", async () => {
  for (const operation of routes.filter(route => !route.access.startsWith("public") && !route.access.startsWith("owner/admin"))) {
    const path = operation.path.replace(/:[A-Za-z]+/g, randomUUID());
    const result = await request(app, operation.method, path);
    assert.ok([401, 403, 404, 415, 422].includes(result.status), `${operation.method} ${path}: ${JSON.stringify(result)}`);
  }
});

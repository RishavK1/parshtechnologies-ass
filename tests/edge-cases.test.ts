import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { access, request, testApp } from "./helpers.ts";

const app = testApp();
const run = randomUUID().slice(0, 8);
let companyId: string;
let categoryId: string;
let productId: string;
let complianceId: string;

async function upload(company: string, purpose: string, filename: string, mime: string, bytes: Buffer, actor = "supplier") {
  const intent = await request(app, "POST", "/files/uploads", actor, { company_id: company, purpose, filename, mime_type: mime, size: bytes.length });
  assert.equal(intent.status, 200, JSON.stringify(intent));
  const id = intent.data.id;
  const response = await app.handle(new Request(`http://localhost/api/v1/files/${id}/content`, { method: "PUT",
    headers: { authorization: `Bearer ${access.tokens[actor]}`, "content-type": mime }, body: new Uint8Array(bytes) }));
  assert.equal(response.status, 200, await response.text());
  assert.equal((await request(app, "POST", `/files/${id}/confirm`, actor)).status, 200);
  return id as string;
}

before(async () => {
  const company = await request(app, "POST", "/companies", "supplier", { kind: "supplier", name: `Verified edge supplier ${run}` });
  assert.equal(company.status, 200);
  companyId = company.data.id;
  const fileId = await upload(companyId, "verification", "business.pdf", "application/pdf", Buffer.from("%PDF-1.7 business verification"));
  const verification = await request(app, "POST", `/companies/${companyId}/verifications`, "supplier", { file_ids: [fileId] });
  assert.equal(verification.status, 200);
  assert.equal((await request(app, "POST", `/admin/verifications/${verification.data.id}/decision`, "admin", { decision: "approved", note: "Edge fixture reviewed" })).status, 200);
  const category = await request(app, "POST", "/admin/categories", "admin", {
    name: `Fractional goods ${run}`, slug: `fractional-${run}`,
    definitions: { grade: { label: "Grade", required: true, values: ["standard", "premium"] } },
    rules: { moq: "0.5", pack_size: "0.25", lead_time_days: 1, required_compliance: ["safety"] },
  });
  assert.equal(category.status, 200);
  categoryId = category.data.id;
  const details = await request(app, "GET", `/categories/${categoryId}`);
  const product = await request(app, "POST", "/supplier/products", "supplier", {
    supplier_id: companyId, category_id: categoryId, schema_id: details.data.schema.id,
    name: `Fractional goods ${run}`, sku: `FRACTION-${run}`, tax_bps: 0,
    allowed_options: { grade: ["standard", "premium"] }, unit: "kg", inventory_mode: "configuration",
  });
  assert.equal(product.status, 200, JSON.stringify(product));
  productId = product.data.id;
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/tiers`, "supplier", {
    tiers: [{ min_quantity: "0.5", unit_price: "1.25" }],
  })).status, 200);
});
after(async () => app.close());

test("required compliance blocks publication until confirmed own-company document is attached", async () => {
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).error.code, "COMPLIANCE_REQUIRED");
  complianceId = await upload(companyId, "compliance", "safety.pdf", "application/pdf", Buffer.from("%PDF-1.7 safety compliance"));
  const associated = await request(app, "PUT", `/supplier/products/${productId}/files`, "supplier", {
    files: [{ file_id: complianceId, compliance_type: "safety", public: false }],
  });
  assert.equal(associated.status, 200, JSON.stringify(associated));
  assert.equal((await request(app, "GET", `/supplier/products/${productId}/files`, "supplier")).data.length, 1);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).status, 200);
  assert.equal((await request(app, "GET", `/files/${complianceId}/download`)).status, 404);
});
test("configuration stock is separate and pricing reports shortages without bypassing rules", async () => {
  const base = { product_id: productId, quantity: "0.5", configuration: { grade: "standard" } };
  assert.equal((await request(app, "POST", "/pricing/preview", "buyer", base)).data.in_stock, false);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", {
    configuration: { grade: "standard" }, delta: "1.25", reason: "Grade-specific stock", request_key: `config-${run}`,
  })).status, 200);
  const standard = await request(app, "POST", "/pricing/preview", "buyer", base);
  assert.equal(standard.data.in_stock, true);
  assert.equal(standard.data.total, "0.63");
  assert.equal(standard.data.available_quantity, "1.2500");
  const premium = await request(app, "POST", "/pricing/preview", "buyer", { ...base, configuration: { grade: "premium" } });
  assert.equal(premium.data.available_quantity, "0");
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/inventory-adjustments`, "supplier", {
    configuration: {}, delta: "1", reason: "Missing grade", request_key: `missing-${run}`,
  })).error.code, "MISSING_ATTRIBUTE");
  assert.equal((await request(app, "PATCH", `/supplier/products/${productId}`, "supplier", { unit: "piece" })).error.code, "STOCK_CONFIGURATION_CONFLICT");
});
test("supplier-specific commission overrides category and global schedules", async () => {
  assert.equal((await request(app, "POST", "/admin/commission-rules", "admin", {
    category_id: categoryId, rate_bps: 500, starts_at: "2026-01-01T00:00:00Z",
  })).status, 200);
  assert.equal((await request(app, "POST", "/admin/commission-rules", "admin", {
    supplier_id: companyId, rate_bps: 2000, starts_at: "2026-01-01T00:00:00Z",
  })).status, 200);
  const price = await request(app, "POST", "/pricing/preview", "supplier", {
    product_id: productId, quantity: "1", configuration: { grade: "standard" },
  });
  assert.equal(price.status, 200, JSON.stringify(price));
  assert.equal(price.data.commission, "0.25");
  assert.equal(price.data.supplier_merchandise_payable, "1.00");
});
test("category rules cannot leave published products without valid prices or compliance", async () => {
  const lowerMoq = await request(app, "PUT", `/admin/categories/${categoryId}/rules`, "admin", {
    moq: "0.25", pack_size: "0.25", lead_time_days: 1, required_compliance: ["safety"],
  });
  assert.equal(lowerMoq.error.code, "RULES_AFFECT_PUBLISHED_PRODUCTS");
  const newCompliance = await request(app, "PUT", `/admin/categories/${categoryId}/rules`, "admin", {
    moq: "0.5", pack_size: "0.25", lead_time_days: 1, required_compliance: ["safety", "extra-certificate"],
  });
  assert.equal(newCompliance.error.code, "RULES_AFFECT_PUBLISHED_PRODUCTS");
  const category = await request(app, "GET", `/categories/${categoryId}`);
  assert.deepEqual(category.data.rules.required_compliance, ["safety"]);
});
test("explicitly public compliance document downloads only while its product is published", async () => {
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/files`, "supplier", {
    files: [{ file_id: complianceId, compliance_type: "safety", public: true }],
  })).status, 200);
  assert.equal((await request(app, "GET", `/files/${complianceId}/download`)).status, 404);
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/publish`, "supplier")).status, 200);
  const response = await app.handle(new Request(`http://localhost/api/v1/files/${complianceId}/download`));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal((await request(app, "POST", `/supplier/products/${productId}/archive`, "supplier")).status, 200);
  assert.equal((await request(app, "GET", `/files/${complianceId}/download`)).status, 404);
});
test("confirmed image type can attach; unrelated company file cannot", async () => {
  const image = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(16)]);
  const imageId = await upload(companyId, "product_image", "image.png", "image/png", image);
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/files`, "supplier", {
    files: [{ file_id: imageId, compliance_type: null, public: false }],
  })).error.code, "PRIVATE_IMAGE");
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/files`, "supplier", {
    files: [{ file_id: imageId, compliance_type: null, public: true }, { file_id: complianceId, compliance_type: "safety", public: false }],
  })).status, 200);
  const foreign = await upload(access.companies.supplier, "compliance", "foreign.pdf", "application/pdf", Buffer.from("%PDF-1.7 other company compliance"));
  assert.equal((await request(app, "PUT", `/supplier/products/${productId}/files`, "supplier", {
    files: [{ file_id: foreign, compliance_type: "safety", public: false }],
  })).status, 404);
});
test("concurrent category schema versions are unique and sequential", async () => {
  const versions = await Promise.all([1, 2].map(() => request(app, "POST", `/admin/categories/${categoryId}/schemas`, "admin", {
    definitions: { grade: { label: "Grade", required: true, values: ["standard", "premium"] } },
  })));
  assert.deepEqual(versions.map(result => result.status), [200, 200]);
  assert.deepEqual(versions.map(result => result.data.version).sort(), [2, 3]);
});
test("unknown category associations and invalid attribute definitions rejected", async () => {
  assert.equal((await request(app, "PATCH", `/supplier/profile?company_id=${companyId}`, "supplier", {
    public_name: "Valid name", description: "", category_ids: [randomUUID()],
  })).error.code, "INVALID_CATEGORIES");
  assert.equal((await request(app, "POST", `/admin/categories/${categoryId}/schemas`, "admin", {
    definitions: { grade: { label: "Grade", required: true, values: ["standard", "standard"] } },
  })).status, 422);
  assert.equal((await request(app, "PATCH", `/admin/categories/${categoryId}`, "admin", { active: false })).status, 200);
  assert.equal((await request(app, "GET", `/categories/${categoryId}`)).status, 404);
});
test("admin cannot approve their own verification submission", async () => {
  const company = await request(app, "POST", "/companies", "admin", { kind: "buyer", name: `Admin-owned ${run}` });
  const file = await upload(company.data.id, "verification", "self.pdf", "application/pdf", Buffer.from("%PDF-1.7 self verification demo"), "admin");
  const submission = await request(app, "POST", `/companies/${company.data.id}/verifications`, "admin", { file_ids: [file] });
  assert.equal(submission.status, 200, JSON.stringify(submission));
  assert.equal((await request(app, "POST", `/admin/verifications/${submission.data.id}/decision`, "admin", { decision: "approved", note: "Cannot self-approve" })).error.code, "SELF_APPROVAL");
});

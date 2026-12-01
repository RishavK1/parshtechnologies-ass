import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/server/app.ts";
import { readConfig } from "../src/server/config.ts";

const access = JSON.parse(await readFile(".local/hosted-access.json", "utf8")) as {
  project: string; actors: Record<string, { email: string; password: string; companyId?: string }>;
};
const config = readConfig();
if (config.authMode !== "supabase" || config.supabase?.url !== `https://${access.project}.supabase.co`) {
  throw new Error("Use the explicitly prepared assignment project and hosted environment.");
}
const app = createApp(config);
const sessions: Record<string, string> = {};
async function call(method: string, path: string, actor?: string, body?: unknown) {
  const response = await app.handle(new Request(`http://localhost/api/v1${path}`, {
    method, headers: { ...(actor ? { authorization: `Bearer ${sessions[actor]}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }), "idempotency-key": randomUUID() },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  const payload = await response.json();
  if (!response.ok) throw new Error(`${method} ${path}: ${payload.error?.code ?? response.status}`);
  return payload.data;
}

const products = [
  ["packaging", "Corrugated Shipping Boxes", "piece", 18, 1800],
  ["packaging", "Kraft Retail Carry Bags", "piece", 8, 1800],
  ["apparel-uniforms", "Cotton Workwear Uniforms", "piece", 420, 500],
  ["apparel-uniforms", "Hospitality Staff Shirts", "piece", 360, 500],
  ["electronic-components", "Industrial Terminal Blocks", "piece", 24, 1800],
  ["electronic-components", "PCB Connector Housings", "piece", 12, 1800],
  ["food-ingredients", "Bulk Long-Grain Rice", "kg", 65, 500],
  ["food-ingredients", "Wholegrain Wheat Flour", "kg", 42, 500],
  ["industrial-supplies", "Hex Head Fasteners", "piece", 6, 1800],
  ["industrial-supplies", "Workshop Mounting Brackets", "piece", 85, 1800],
  ["office-hospitality", "Desktop Document Trays", "piece", 110, 1800],
  ["office-hospitality", "Restaurant Menu Holders", "piece", 95, 1800],
] as const;

try {
  for (const actor of ["admin", "supplier", "otherSupplier"]) {
    const login = await call("POST", "/auth/login", undefined, {
      email: access.actors[actor].email, password: access.actors[actor].password,
    });
    sessions[actor] = login.session.access_token;
  }
  const categories = await call("GET", "/categories") as { id: string; slug: string }[];
  for (const [index, actor] of ["supplier", "otherSupplier"].entries()) {
    const companyId = access.actors[actor].companyId;
    if (!companyId) throw new Error("Run hosted integration setup before seeding the catalogue.");
    let company = await call("GET", `/companies/${companyId}`, actor);
    const name = index === 0 ? "Parsh Industrial Supply" : "Atlas Wholesale Co.";
    await call("PATCH", `/companies/${companyId}`, actor, { name });
    if (company.verification_status === "unverified") {
      const bytes = Buffer.from("%PDF-1.4\n% Assignment-only supplier verification fixture\n%%EOF\n");
      const intent = await call("POST", "/files/uploads", actor, {
        company_id: companyId, filename: "assignment-verification.pdf", purpose: "verification",
        mime_type: "application/pdf", size: bytes.length,
      });
      const upload = await app.handle(new Request(`http://localhost/api/v1/files/${intent.id}/content`, {
        method: "PUT", headers: { authorization: `Bearer ${sessions[actor]}`, "content-type": "application/pdf" }, body: bytes,
      }));
      if (!upload.ok) throw new Error("Supplier evidence upload was not confirmed; inspect before retrying.");
      await call("POST", `/files/${intent.id}/confirm`, actor);
      const submitted = await call("POST", `/companies/${companyId}/verifications`, actor, { file_ids: [intent.id] });
      await call("POST", `/admin/verifications/${submitted.id}/decision`, "admin", {
        decision: "approved", note: "Assignment-only fixture; not a claim of external business verification.",
      });
      company = await call("GET", `/companies/${companyId}`, actor);
    }
    if (company.verification_status !== "approved") throw new Error("Supplier must complete verification before catalogue seeding.");
    await call("PATCH", `/supplier/profile?company_id=${companyId}`, actor, {
      public_name: name, description: "Assignment demonstration supplier offering configurable wholesale products and volume pricing.",
      category_ids: categories.map(category => category.id),
    });
    const existing = await call("GET", `/supplier/products?company_id=${companyId}&limit=100`, actor);
    for (const [number, [slug, productName, unit, price, tax]] of products.entries()) {
      if (number % 2 !== index) continue;
      const sku = `EVAL-${String(number + 1).padStart(3, "0")}`;
      const category = categories.find(item => item.slug === slug)!;
      const detail = await call("GET", `/categories/${category.id}`);
      const options = Object.fromEntries(Object.entries(detail.schema.definitions as Record<string, { values: string[] }>)
        .map(([key, definition]) => [key, definition.values]));
      let product = existing.items.find((item: { sku: string }) => item.sku === sku);
      if (!product) product = await call("POST", "/supplier/products", actor, {
        supplier_id: companyId, category_id: category.id, schema_id: detail.schema.id, sku,
        name: productName, unit, description: `${productName} for business procurement. Choose available specifications and quantity to see transparent volume pricing. Demonstration catalogue item.`,
        tax_bps: tax, allowed_options: options, inventory_mode: "product",
      });
      if (product.state === "published") continue;
      await call("PUT", `/supplier/products/${product.id}/tiers`, actor, {
        tiers: [{ min_quantity: "100", unit_price: price.toFixed(2) },
          { min_quantity: "500", unit_price: (price * 0.92).toFixed(2) },
          { min_quantity: "1000", unit_price: (price * 0.85).toFixed(2) }],
      });
      await call("POST", `/supplier/products/${product.id}/inventory-adjustments`, actor, {
        delta: "10000", reason: "Assignment catalogue opening stock", request_key: `seed_stock_${sku}`,
      });
      await call("POST", `/supplier/products/${product.id}/publish`, actor);
    }
  }
  console.log("Verified 12 published catalogue products across six categories and two approved demonstration suppliers.");
} finally {
  await Promise.allSettled(Object.keys(sessions).map(actor => call("POST", "/auth/logout", actor)));
  await app.close();
}

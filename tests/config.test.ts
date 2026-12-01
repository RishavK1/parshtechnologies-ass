import { test } from "node:test";
import assert from "node:assert/strict";
import { readConfig } from "../src/server/config.ts";
import { readLocalIdentity } from "../src/server/auth.ts";
import { parse } from "../src/server/shared/errors.ts";
import { attributes, id, patchSchema } from "../src/server/shared/validation.ts";
import { productInput } from "../src/server/catalogue/schemas.ts";
import { z } from "zod";

test("production rejects local identity mode", () => {
  const previous = process.env.NODE_ENV;
  try {
    Reflect.set(process.env, "NODE_ENV", "production");
    assert.throws(() => readConfig(), /Local identity is prohibited/);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", previous);
  }
});
test("disabled auth fails closed rather than trusting caller claims", () => {
  const config = { ...readConfig(), authMode: "disabled" as const };
  assert.throws(() => readLocalIdentity(new Request("http://localhost", {
    headers: { authorization: `Bearer ${"a".repeat(43)}` },
  }), config), { code: "AUTH_NOT_CONNECTED" });
});
test("partial product updates never populate omitted creation defaults", () => {
  assert.deepEqual(parse(patchSchema(productInput.omit({ supplier_id: true })), { name: "New name" }), { name: "New name" });
});
test("patches reject unknown fields and empty bodies", () => {
  const schema = patchSchema(z.object({ display_name: z.string(), country: z.string().default("IN") }));
  assert.throws(() => parse(schema, {}), { code: "VALIDATION_ERROR" });
  assert.throws(() => parse(schema, { role: "admin" }), { code: "VALIDATION_ERROR" });
  assert.deepEqual(parse(schema, { display_name: "Name" }), { display_name: "Name" });
});
test("reserved object keys cannot become attribute names", () => {
  assert.throws(() => parse(attributes, { constructor: "bad" }), { code: "VALIDATION_ERROR" });
  assert.throws(() => parse(attributes, JSON.parse('{"__proto__":"bad"}')), { code: "VALIDATION_ERROR" });
});
test("excessively nested input is rejected before schema traversal", () => {
  let input: unknown = {};
  for (let i = 0; i < 30; i++) input = { nested: input };
  assert.throws(() => parse(z.unknown(), input), { code: "VALIDATION_ERROR" });
});
test("UUID input is normalised for database and storage consistency", () => {
  assert.equal(parse(id, "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA"), "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
});
test("hosted config rejects owner credentials, mixed-project roles, unsafe TLS and redirects", () => {
  const original = { ...process.env };
  const good = {
    AUTH_MODE: "supabase", APP_ENV: "production",
    DATABASE_URL: "postgresql://pt_market_app.projectref:random@aws-1-ap-south-1.pooler.supabase.com:6543/postgres?sslmode=verify-full",
    SUPABASE_URL: "https://projectref.supabase.co", SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    SUPABASE_SECRET_KEY: "sb_secret_test", AUTH_REDIRECT_URL: "https://app.example/auth/callback",
    LOCAL_AUTH_TOKENS: "{}",
  };
  try {
    Object.assign(process.env, good);
    assert.equal(readConfig().supabase?.url, good.SUPABASE_URL);
    for (const [key, value] of [
      ["DATABASE_URL", good.DATABASE_URL.replace("pt_market_app.projectref", "postgres.projectref")],
      ["DATABASE_URL", good.DATABASE_URL.replace("pt_market_app.projectref", "pt_market_app.otherproject")],
      ["DATABASE_URL", good.DATABASE_URL.replace("verify-full", "require")],
      ["SUPABASE_URL", "http://projectref.supabase.co"],
      ["SUPABASE_URL", "https://attacker.example"],
      ["SUPABASE_SECRET_KEY", "sb_publishable_not_a_secret"],
      ["SUPABASE_PUBLISHABLE_KEY", "sb_secret_not_a_public_key"],
      ["AUTH_REDIRECT_URL", "http://attacker.example/callback"],
      ["SUPABASE_FILES_BUCKET", "../escape"],
    ]) {
      Object.assign(process.env, good);
      delete process.env.SUPABASE_FILES_BUCKET;
      process.env[key] = value;
      assert.throws(() => readConfig(), key);
    }
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
    Object.assign(process.env, original);
  }
});

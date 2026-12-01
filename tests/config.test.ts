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
    process.env.NODE_ENV = "production";
    assert.throws(() => readConfig(), /Local identity is prohibited/);
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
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

import { test } from "node:test";
import assert from "node:assert/strict";
import { emailAddressProblem } from "../src/server/shared/email.ts";

test("signup email policy rejects fake, reserved and disposable addresses", () => {
  for (const address of [
    "test@test.com", "TEST@TEST.COM", "user@example.com", "buyer@example.org",
    "x@sub.example.com", "buyer@mailinator.com", "x@inbox.mailinator.com",
    "test@gmail.com", "t.e.s.t+orders@gmail.com", "fake@parshtechnologies.com",
    "you@company.com", "not-an-email", "a@b", "@company.com", "buyer@",
    "buyer@-company.com", "buyer@company..com", "buyer@company.c",
    "buyer@localhost", "buyer@company.com.", "buyer@@company.com",
    "buyer@company.com:80", "buyer@127.0.0.1",
  ]) assert.ok(emailAddressProblem(address), address);
  assert.match(emailAddressProblem("test@test.com")!, /work email/i);
  assert.match(emailAddressProblem("buyer@mailinator.com")!, /Temporary or disposable/i);
  assert.match(emailAddressProblem("not-an-email")!, /complete email/i);
  assert.match(emailAddressProblem(`${"a".repeat(60)}@${"b".repeat(190)}.com`)!, /too long/i);
});

test("signup email policy accepts work and Gmail addresses", () => {
  for (const address of [
    "priya.sharma@gmail.com", "buyer@parshtechnologies.com",
    "sales@acme-industries.co.uk", "info@pt-market.in",
    "john+orders@outlook.com", "ana@münchen.de",
  ]) assert.equal(emailAddressProblem(address), null, address);
});

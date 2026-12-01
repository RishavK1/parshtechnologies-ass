import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { closePeriod, commissionFromForm, commissionPeriod, definitionsFromDraft, draftFromDefinitions, eventLink, rulesFromForm } from "../src/components/phase3/admin/model.ts";
import type { Commission } from "../src/components/phase3/admin/model.ts";

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};
const rule: Commission = { id: "rule", category_id: null, supplier_id: null, rate_bps: 250, starts_at: "2027-01-01T00:00:00Z", ends_at: "2027-02-01T00:00:00Z" };
const source = (file: string) => readFile(new URL(`../src/components/phase3/admin/${file}`, import.meta.url), "utf8");

test("structured category builder round-trips required enumerated attributes", () => {
  const definitions = { colour: { label: "Colour", required: true, values: ["Blue", "Red"] }, size: { label: "Size", required: false, values: ["S", "M"] } };
  assert.deepEqual(definitionsFromDraft(draftFromDefinitions(definitions)), definitions);
  assert.deepEqual(definitionsFromDraft([]), {});
});
test("category builder rejects reserved keys, duplicate keys and unsupported keys", () => {
  for (const key of ["constructor", "prototype", "__proto__", "Size", "1size", "two words", "x".repeat(41)])
    assert.throws(() => definitionsFromDraft([{ key, label: "Size", required: true, values: "Small" }]));
  assert.throws(() => definitionsFromDraft([{ key: "size", label: "Size", required: true, values: "S" }, { key: "size", label: "Other", required: false, values: "M" }]));
});
test("category builder trims options, rejects duplicates and enforces backend bounds", () => {
  assert.deepEqual(definitionsFromDraft([{ key: "size", label: " Size ", required: false, values: " S \n\n M " }]), { size: { label: "Size", required: false, values: ["S", "M"] } });
  for (const values of ["", "S\n S", "x".repeat(121), Array.from({ length: 101 }, (_, i) => String(i)).join("\n")])
    assert.throws(() => definitionsFromDraft([{ key: "size", label: "Size", required: true, values }]));
  assert.throws(() => definitionsFromDraft([{ key: "size", label: " ", required: true, values: "S" }]));
  assert.throws(() => definitionsFromDraft(Array.from({ length: 31 }, (_, i) => ({ key: `a${i}`, label: "Choice", required: true, values: "S" }))));
});
test("category ordering rules preserve decimal precision and normalize compliance lines", () => {
  assert.deepEqual(rulesFromForm(form({ moq: "0.0001", pack_size: "9999999999.9999", lead_time_days: "3650", required_compliance: " food_safety_certificate \n\n material_test_report " })), {
    moq: "0.0001", pack_size: "9999999999.9999", lead_time_days: 3650, required_compliance: ["food_safety_certificate", "material_test_report"],
  });
});
test("category ordering rules reject invalid numeric and compliance inputs", () => {
  const valid = { moq: "1", pack_size: "1", lead_time_days: "0", required_compliance: "" };
  for (const value of ["0", "0.0000", "-1", "1e2", "01", "1.00001", "10000000000", "Infinity"])
    assert.throws(() => rulesFromForm(form({ ...valid, moq: value })));
  for (const value of ["", "-1", "1.5", "3651", "1e2"])
    assert.throws(() => rulesFromForm(form({ ...valid, lead_time_days: value })));
  for (const value of ["safety\nsafety", "x".repeat(81), Array.from({ length: 21 }, (_, i) => `type_${i}`).join("\n")])
    assert.throws(() => rulesFromForm(form({ ...valid, required_compliance: value })));
});
test("commission periods use inclusive starts and exclusive ends", () => {
  assert.equal(commissionPeriod(rule, Date.parse(rule.starts_at) - 1), "scheduled");
  assert.equal(commissionPeriod(rule, Date.parse(rule.starts_at)), "effective");
  assert.equal(commissionPeriod(rule, Date.parse(rule.ends_at!) - 1), "effective");
  assert.equal(commissionPeriod(rule, Date.parse(rule.ends_at!)), "ended");
  assert.equal(commissionPeriod({ ...rule, ends_at: null }, Date.parse("2028-01-01")), "effective");
});
test("commission creation maps a single scope and exact basis points", () => {
  const values = { scope: "global", target_id: "", rate: "2.55", starts_at: "2027-01-01T00:00:00Z", ends_at: "" };
  assert.deepEqual(commissionFromForm(form(values)), { category_id: null, supplier_id: null, rate_bps: 255, starts_at: "2027-01-01T00:00:00.000Z", ends_at: null });
  const target = "11111111-1111-4111-8111-111111111111";
  assert.equal(commissionFromForm(form({ ...values, scope: "supplier", target_id: target })).supplier_id, target);
  assert.equal(commissionFromForm(form({ ...values, scope: "category", target_id: target })).supplier_id, null);
  assert.equal(commissionFromForm(form({ ...values, scope: "category", target_id: target })).category_id, target);
});
test("commission creation rejects invalid scope, precision, identity and periods", () => {
  const valid = { scope: "global", rate: "2.5", starts_at: "2027-01-01T00:00:00Z", ends_at: "" };
  for (const rate of ["", "-1", "100.01", "2.555", "1e2", "Infinity", "01"])
    assert.throws(() => commissionFromForm(form({ ...valid, rate })));
  for (const rate of ["0", "0.01", "100", "100.00"]) assert.doesNotThrow(() => commissionFromForm(form({ ...valid, rate })));
  assert.throws(() => commissionFromForm(form({ ...valid, scope: "both" })));
  assert.throws(() => commissionFromForm(form({ ...valid, scope: "supplier", target_id: "invalid" })));
  assert.throws(() => commissionFromForm(form({ ...valid, ends_at: valid.starts_at })));
  assert.throws(() => commissionFromForm(form({ ...valid, starts_at: "" })));
});
test("closing rules cannot extend a period or rewrite historical periods", () => {
  const now = Date.parse("2027-01-15T00:00:00Z");
  assert.deepEqual(closePeriod(rule, "2027-01-20T00:00:00Z", now), { ends_at: "2027-01-20T00:00:00.000Z" });
  for (const value of ["2026-12-31T00:00:00Z", "2027-01-14T00:00:00Z", "2027-02-02T00:00:00Z", ""])
    assert.throws(() => closePeriod(rule, value, now));
  assert.doesNotThrow(() => closePeriod({ ...rule, ends_at: null }, "2027-03-01T00:00:00Z", now));
});
test("audit deep links are explicit and unsupported entity kinds remain plain text", () => {
  assert.equal(eventLink({ action: "category.schema_created", entity_id: "c" }), "/workspaces/admin/categories/c");
  assert.equal(eventLink({ action: "company.status_changed", entity_id: "c" }), "/workspaces/admin/businesses/c");
  assert.equal(eventLink({ action: "order.created", entity_id: "o" }), "/workspaces/admin/orders/o");
  assert.equal(eventLink({ action: "commission.created", entity_id: "c" }), null);
  assert.equal(eventLink({ action: "user.status_changed", entity_id: "u" }), null);
});
test("admin entrypoint fails closed for inactive and non-admin profiles", async () => {
  const text = await source("index.tsx");
  assert.match(text, /!profile\.is_admin \|\| profile\.status !== "active"/);
  for (const section of ["categories", "businesses", "commissions", "users", "audit"])
    assert.match(text, new RegExp(`section === "${section}"`));
});
test("management uses real admin routes and protects the administrator's own status", async () => {
  const text = await source("oversight.tsx");
  assert.match(text, /item\.id === profile\.id/);
  assert.match(text, /disabled=\{own\}/);
  assert.match(text, /\/admin\/audit-events/);
  assert.match(text, /\/admin\/companies\?page=/);
  assert.doesNotMatch(text, /api[^;\n]*`\/companies\/\$\{/);
  assert.match(text, /<Confirmation/);
  assert.doesNotMatch(text, /clear.history|role.grant|password.reset/i);
});
test("category editors use structured controls and immutable version writes", async () => {
  const text = await source("categories.tsx");
  assert.match(text, /definitionsFromDraft\(rows\)/);
  assert.match(text, /\/admin\/categories\/\$\{category\.id\}\/schemas/);
  assert.match(text, /method: "POST", body: \{ definitions: pending \}/);
  assert.match(text, /category\.schemas\.map/);
  assert.match(text, /changeKey=\{JSON\.stringify\(rows\)\}/);
  assert.doesNotMatch(text, /JSON\.parse|raw.?json/i);
  assert.match(text, /Update or archive affected products/);
});
test("commission UI explains actual precedence, exact periods and no retroactive earnings", async () => {
  const text = await source("commissions.tsx");
  assert.match(text, /supplier rule overrides category and global rules/);
  assert.match(text, /start is inclusive and the end is exclusive/);
  assert.match(text, /historical earned commission/);
  assert.match(text, /body: \{ ends_at: end \}/);
  assert.doesNotMatch(text, /method: "PATCH"[^;\n]*rate_bps/);
});
test("admin surfaces preserve shared navigation/dialogs and token-only responsive styling", async () => {
  for (const file of ["categories.tsx", "commissions.tsx", "oversight.tsx"]) {
    const text = await source(file);
    assert.match(text, /WorkspaceLink/);
    assert.doesNotMatch(text, /window\.(?:alert|confirm|prompt)|location\.(?:href|assign|reload)|<a\s/);
  }
  const css = await source("admin.css");
  assert.match(css, /@media/);
  assert.match(css, /min-height: 44px/);
  assert.match(css, /text-decoration: none/);
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b|rgba?\(|oklch\(|outline-offset/i);
  const globals = await readFile(new URL("../src/app/globals.css", import.meta.url), "utf8");
  for (const variable of css.matchAll(/var\((--[\w-]+)\)/g)) assert.ok(globals.includes(`${variable[1]}:`), `Unknown CSS token ${variable[1]}`);
});

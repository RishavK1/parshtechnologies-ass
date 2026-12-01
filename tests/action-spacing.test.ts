import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("homepage quick-view actions have a wrapping token-spaced group and mobile stacking", () => {
  const source = readFileSync("src/components/home/homepage.tsx", "utf8");
  const css = readFileSync("src/app/globals.css", "utf8");
  assert.match(source, /<div className="product-dialog-actions"><a className="button button-primary"/);
  assert.match(css, /\.product-dialog-actions \{[^}]*display: flex;[^}]*flex-wrap: wrap;[^}]*gap: var\(--space-3\)/);
  assert.match(css, /@media \(max-width: 480px\) \{ \.product-dialog-actions \{ flex-direction: column/);
  assert.match(css, /\.product-dialog-actions \.button \{ width: 100%; min-height: 44px/);
});
test("shared form and table actions wrap with consistent named gaps", () => {
  const css = readFileSync("src/app/workspace.css", "utf8");
  assert.match(css, /\.form-actions \{[^}]*gap: var\(--space-3\);[^}]*flex-wrap: wrap/);
  assert.match(css, /\.table-actions \{[^}]*flex-wrap: wrap;[^}]*gap: var\(--space-3\)/);
});
test("dashboard overview panels stretch to a shared row height without fixed clipping", () => {
  const css = readFileSync("src/app/marketplace.css", "utf8");
  assert.match(css, /\.p2-dashboard-grid \{[^}]*align-items: stretch/);
  assert.match(css, /\.p2-dashboard-grid > \.app-panel \{[^}]*flex-direction: column/);
  assert.match(css, /\.p2-dashboard-grid > \.app-panel > \.app-empty \{[^}]*flex: 1/);
});

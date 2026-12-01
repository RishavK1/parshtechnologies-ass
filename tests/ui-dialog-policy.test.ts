import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

async function sources(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const groups = await Promise.all(entries.map(entry => entry.isDirectory() ? sources(join(directory, entry.name)) : Promise.resolve(/\.(tsx?|css)$/.test(entry.name) ? [join(directory, entry.name)] : [])));
  return groups.flat();
}
test("application UI never opens browser-native prompts or native leave warnings", async () => {
  for (const file of await sources("src/components")) {
    const text = await readFile(file, "utf8");
    assert.doesNotMatch(text, /\b(?:window\.)?(?:alert|confirm|prompt)\s*\(/, file);
    assert.doesNotMatch(text, /beforeunload/, file);
  }
});
test("discard and category guards use the shared accessible modal and fail closed", async () => {
  const modal = await readFile("src/components/workspace/confirmation.tsx", "utf8");
  assert.match(modal, /<dialog/);
  assert.match(modal, /aria-labelledby=\{titleId\}/);
  assert.match(modal, /aria-describedby=\{descriptionId\}/);
  assert.match(modal, /Keep editing/);
  assert.match(modal, /if \(!event.defaultPrevented\) resolve\(false\)/);
  const nav = await readFile("src/components/workspace/navigation.tsx", "utf8");
  assert.match(nav, /confirmNavigation\(blocks\)/);
  assert.match(nav, /if \(!accepted \|\| location\.pathname !== pathname \|\| !notifyCaller\(\)\) return/);
  const editor = await readFile("src/components/phase2/supplier/product-editor.tsx", "utf8");
  assert.match(editor, /requestNavigation\(\{ title: "Change product category\?"/);
});
test("UI action links never request underlined styling", async () => {
  for (const root of ["src/components", "src/app"]) for (const file of await sources(root)) {
    if (!file.endsWith(".css")) continue;
    assert.doesNotMatch(await readFile(file, "utf8"), /text-decoration(?:-line)?:\s*underline/, file);
  }
});
test("catalogue cards expose a full-card primary link without nesting supplier actions", async () => {
  const source = await readFile("src/components/phase2/catalogue/shared.tsx", "utf8");
  assert.match(source, /className="p2-product-link"/);
  assert.match(source, /className="p2-product-supplier-link"/);
  const css = await readFile("src/components/phase2/catalogue/catalogue.css", "utf8");
  assert.match(css, /\.p2-product-link::after \{[^}]*inset: 0/);
  assert.match(css, /\.p2-product-supplier-link \{[^}]*z-index: 2/);
  assert.match(css, /\.p2-stack\.p2-saved-lists > .app-panel/);
});

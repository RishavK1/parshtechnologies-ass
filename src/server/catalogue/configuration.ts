import { createHash } from "node:crypto";
import type { Definitions } from "./schemas.ts";
import { requireValue } from "../shared/errors.ts";

export function validateProductOptions(
  definitions: Definitions,
  options: Record<string, string[]>,
  excluded: Record<string, string>[],
  adjustments: Record<string, Record<string, string>>,
) {
  for (const [key, definition] of Object.entries(definitions)) {
    requireValue(!definition.required || options[key]?.length, 422, "MISSING_OPTIONS", `Configure ${key}.`);
  }
  for (const [key, values] of Object.entries(options)) {
    requireValue(Object.hasOwn(definitions, key) && values.every(value => definitions[key].values.includes(value)), 422, "INVALID_OPTIONS", `Invalid options for ${key}.`);
  }
  for (const combination of excluded) {
    requireValue(Object.keys(combination).length > 0, 422, "INVALID_EXCLUSION", "An excluded combination cannot be empty.");
    for (const [key, value] of Object.entries(combination)) {
      requireValue(options[key]?.includes(value), 422, "INVALID_EXCLUSION", "Excluded values must be available options.");
    }
  }
  for (const [key, values] of Object.entries(adjustments)) {
    for (const value of Object.keys(values)) requireValue(options[key]?.includes(value), 422, "INVALID_ADJUSTMENT", "Price adjustments must match configured options.");
  }
}

export function validateConfiguration(definitions: Definitions, options: Record<string, string[]>, excluded: Record<string, string>[], selection: Record<string, string>) {
  for (const [key, definition] of Object.entries(definitions)) {
    requireValue(!definition.required || selection[key], 422, "MISSING_ATTRIBUTE", `Select ${key}.`);
  }
  for (const [key, value] of Object.entries(selection)) {
    requireValue(Object.hasOwn(definitions, key) && Object.hasOwn(options, key) && options[key].includes(value), 422, "INVALID_ATTRIBUTE", `Invalid selection for ${key}.`);
  }
  requireValue(!excluded.some(combination => Object.entries(combination).every(([key, value]) => selection[key] === value)),
    422, "INVALID_COMBINATION", "This combination is not available.");
}

export function configurationKey(selection: Record<string, string>) {
  const canonical = Object.fromEntries(Object.entries(selection).sort(([a], [b]) => a.localeCompare(b)));
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

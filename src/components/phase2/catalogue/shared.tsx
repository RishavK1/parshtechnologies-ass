"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api, message } from "../../workspace/api";
import { Empty, Loading, Notice } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { ProductVisual } from "./product-visual";

export type Category = { id: string; name: string; slug: string };
export type Definitions = Record<string, { label: string; required: boolean; values: string[] }>;
export type Product = {
  id: string; supplier_id: string; category_id: string; schema_id: string; sku: string; name: string;
  description: string; unit: string; currency: string; allowed_options: Record<string, string[]>;
  excluded_combinations: Record<string, string>[]; option_adjustments: Record<string, Record<string, string>>;
  moq: string | null; pack_size: string | null; lead_time_days: number | null; tax_bps: number; tax_inclusive: boolean;
};
export type Detail = Product & {
  schema: { id: string; version: number; definitions: Definitions };
  rules: { moq: string; pack_size: string; lead_time_days: number; required_compliance: string[] };
  tiers: { min_quantity: string; unit_price: string }[]; media: { file_id: string; compliance_type: string | null }[];
};
export type Supplier = { company_id: string; public_name: string; description: string; category_ids: string[] };
export type Line = { product_id: string; quantity: string; configuration: Record<string, string> };
export type Price = { name?: string; supplier_id?: string; unit_price: string; display_unit_price?: string; subtotal: string; tax: string; total: string; in_stock?: boolean; available_quantity?: string | null };
export const money = (value: string) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(value));
export const root = (company?: string) => company ? `/workspaces/${encodeURIComponent(company)}` : "";
export const scoped = (path: string, company: string) => `${path}${path.includes("?") ? "&" : "?"}company_id=${encodeURIComponent(company)}`;

export function useRead<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(!!path);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError(""); setLoading(!!path);
    if (path) api<T>(path, { signal: controller.signal }).then(setData).catch(error => {
      if (!controller.signal.aborted) setError(message(error));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, error, loading, reload: () => setRevision(value => value + 1) };
}
export function ReadState({ read, children }: { read: { loading: boolean; error: string; reload: () => void }; children: ReactNode }) {
  if (read.loading) return <Loading />;
  if (read.error) return <Notice tone="error">{read.error} <button type="button" className="button button-secondary" onClick={read.reload}>Try again</button></Notice>;
  return <>{children}</>;
}
/** Retain a key for an unchanged failed intent; a successful action ends that intent. */
export function useCommand() {
  const intent = useRef<{ fingerprint: string; key: string } | null>(null), running = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [success, setSuccess] = useState("");
  async function run<T>(path: string, method: string, body: unknown, done?: (data: T) => void, text = "Changes saved.") {
    if (running.current) return;
    const fingerprint = JSON.stringify([path, method, body]);
    if (intent.current?.fingerprint !== fingerprint) intent.current = { fingerprint, key: crypto.randomUUID() };
    running.current = true; setBusy(true); setError(""); setSuccess("");
    try {
      const options = { method, body, idempotencyKey: intent.current.key };
      const result = await api<T>(path, options);
      intent.current = null; done?.(result); setSuccess(text); return result;
    } catch (error) { setError(message(error)); }
    finally { running.current = false; setBusy(false); }
  }
  return { run, busy, error, success, clear: () => { setError(""); setSuccess(""); } };
}
export function Feedback({ command }: { command: ReturnType<typeof useCommand> }) {
  return <>{command.error && <Notice tone="error">{command.error}</Notice>}{command.success && <Notice tone="success">{command.success}</Notice>}</>;
}
export function SelectField({ label, value, onChange, options, required = false, empty = "Choose an option", disabled = false }: {
  label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[]; required?: boolean; empty?: string; disabled?: boolean;
}) {
  return <label className="app-field"><span>{label}</span><select value={value} onChange={event => onChange(event.target.value)} required={required} disabled={disabled}><option value="">{empty}</option>{options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>;
}
export function Configuration({ product, value, onChange, disabled = false }: { product: Detail; value: Record<string, string>; onChange: (value: Record<string, string>) => void; disabled?: boolean }) {
  return <div className="p2-fields">{Object.entries(product.schema.definitions).filter(([key]) => product.allowed_options[key]?.length).map(([key, definition]) =>
    <SelectField key={key} label={definition.label} required={definition.required} value={value[key] ?? ""} disabled={disabled} options={product.allowed_options[key].map(item => ({ value: item, label: item }))} onChange={selection => {
      const next = { ...value }; if (selection) next[key] = selection; else delete next[key]; onChange(next);
    }} />)}</div>;
}
export function PriceSummary({ price }: { price: Pick<Price, "subtotal" | "tax" | "total" | "display_unit_price"> }) {
  return <dl className="p2-totals">{price.display_unit_price && <><dt>Unit price</dt><dd>{money(price.display_unit_price)}</dd></>}<dt>Subtotal</dt><dd>{money(price.subtotal)}</dd><dt>Tax</dt><dd>{money(price.tax)}</dd><dt>Total</dt><dd><strong>{money(price.total)}</strong></dd></dl>;
}
export function Products({ items, company, categories }: { items: Product[]; company?: string; categories?: Category[] }) {
  return items.length ? <div className="p2-product-grid">{items.map(product => <article key={product.id} className="p2-product-card">
    <ProductVisual name={product.name} categorySlug={categories?.find(category => category.id === product.category_id)?.slug} />
    <div className="p2-product-copy"><h3><WorkspaceLink className="p2-product-link" href={`${root(company)}/catalogue/${product.id}`}>{product.name}</WorkspaceLink></h3><p>{product.sku}</p><p>Sold by {product.unit}{product.moq ? `. Minimum ${product.moq}` : ""}</p><p>Configure to review current pricing.</p><WorkspaceLink className="p2-product-supplier-link" href={`${root(company)}/suppliers/${product.supplier_id}`}>View supplier</WorkspaceLink></div>
  </article>)}</div> : <Empty title="No products found">Try another search or category.</Empty>;
}
export function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (page: number) => void }) {
  return pages > 1 ? <nav className="p2-actions" aria-label="Result pages"><button type="button" className="button button-secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>Previous</button><span>Page {page} of {pages}</span><button type="button" className="button button-secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button></nav> : null;
}

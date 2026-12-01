"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { api, message, type Membership, type Page } from "../../workspace/api";
import { Field, Loading, Notice, Table } from "../../workspace/ui";
import { Pagination } from "../../workspace/business-settings";

export type Line = { product_id: string; quantity: string; configuration: Record<string, string>; unit_price?: string; name?: string; sku?: string; unit?: string; total?: string; tax?: string; tax_bps?: number; tax_inclusive?: boolean };
export type Snapshot = { items: Line[]; subtotal: string; tax: string; total: string; delivery_fee: string; delivery_tax: string; currency: string; supplier_business?: { name: string }; buyer_business?: { name: string } };
export type Terms = { id: string; buyer_id: string; supplier_id: string; expires_at: string; snapshot: Snapshot; acceptance_id?: string | null; acceptance?: { id: string } | null; checkout_id?: string | null };
export type Product = { id: string; supplier_id: string; name: string; sku: string; unit: string; allowed_options: Record<string, string[]>; rules?: { moq: string; pack_size: string }; schema?: { definitions: Record<string, { label: string; required: boolean }> } };
export const root = (company: Membership) => `/workspaces/${encodeURIComponent(company.company_id)}`;
export const money = (value: string | undefined, maximumFractionDigits = 2) => value === undefined ? "Not available" : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits }).format(Number(value));
export const time = (value: string) => new Date(value).toLocaleString("en-IN");
export const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
export const cleanLines = (items: Line[]) => items.map(({ product_id, quantity, configuration }) => ({ product_id, quantity, configuration }));

/** Keys live only in memory. Identical retries reuse an intent; changed inputs are a new intent. */
export function useCommand() {
  const keys = useRef(new Map<string, string>());
  return async function command<T>(path: string, body: unknown = {}, method = "POST"): Promise<T> {
    const identity = JSON.stringify([path, method, body]);
    let key = keys.current.get(identity);
    if (!key) { key = crypto.randomUUID(); keys.current.set(identity, key); }
    const options = { method, body, idempotencyKey: key };
    return api<T>(path, options);
  };
}
export function useRead<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  const lastPath = useRef(path);
  useEffect(() => {
    if (lastPath.current !== path) { setData(null); lastPath.current = path; }
    if (!path) return;
    const controller = new AbortController();
    setError("");
    api<T>(path, { signal: controller.signal }).then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, error, reload: () => setRevision(value => value + 1), setData };
}
export function ReadState({ error, retry, children }: { error: string; retry: () => void; children?: ReactNode }) {
  if (error) return <Notice tone="error">{error} <button type="button" className="text-button" onClick={retry}>Try reading again</button></Notice>;
  return children ?? <Loading />;
}
export function Select({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><select id={id} {...props}>{children}</select></div>;
}
export function TextArea({ label, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><textarea id={id} rows={4} {...props} /></div>;
}
export function TermsSummary({ snapshot }: { snapshot: Snapshot }) {
  return <div className="p2-stack">
    {snapshot.supplier_business && <p>Supplier: <strong>{snapshot.supplier_business.name}</strong></p>}
    <Table caption="Frozen commercial terms" headers={["Product and configuration", "Quantity", "Unit price", "Tax", "Line total"]}>
      {snapshot.items.map((line, i) => <tr key={i}><td><strong>{line.name ?? line.sku ?? `Product ${i + 1}`}</strong><Configuration value={line.configuration} /></td><td>{line.quantity} {line.unit}</td><td>{money(line.unit_price, 4)}{line.tax_inclusive !== undefined && <small className="field-hint">{line.tax_inclusive ? "Includes" : "Excludes"} product tax</small>}</td><td>{money(line.tax)}{line.tax_bps !== undefined && <small className="field-hint">{line.tax_bps / 100}% rate</small>}</td><td>{money(line.total)}</td></tr>)}
    </Table>
    <dl className="detail-list p2-summary"><div><dt>Merchandise subtotal before tax</dt><dd>{money(snapshot.subtotal)}</dd></div><div><dt>Delivery before tax</dt><dd>{money(snapshot.delivery_fee)}</dd></div><div><dt>Delivery tax</dt><dd>{money(snapshot.delivery_tax)}</dd></div><div><dt>Total tax, including delivery tax</dt><dd>{money(snapshot.tax)}</dd></div><div><dt>Total payable (INR)</dt><dd><strong>{money(snapshot.total)}</strong></dd></div></dl>
  </div>;
}
export function Configuration({ value }: { value: Record<string, string> }) {
  return <div className="field-hint">{Object.entries(value).map(([key, option]) => <span key={key}>{key.replaceAll("_", " ")}: {option}{" "}</span>)}</div>;
}
export function Paged<T>({ path, children, empty }: { path: string; children: (items: T[]) => ReactNode; empty: ReactNode }) {
  const [page, setPage] = useState(1);
  const resource = useRead<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&limit=10`);
  if (!resource.data || resource.error) return <ReadState error={resource.error} retry={resource.reload} />;
  return <>{resource.data.items.length ? children(resource.data.items) : empty}<Pagination data={resource.data} onPage={setPage} /></>;
}

/** Edits actual product options, never asks users to author configuration JSON. */
export function LineEditor({ items, onChange, supplierId, buyerCompanyId, prices = false, fixedProducts = false }: {
  items: Line[]; onChange: (lines: Line[]) => void; supplierId: string; buyerCompanyId?: string; prices?: boolean; fixedProducts?: boolean;
}) {
  const [page, setPage] = useState(1), [query, setQuery] = useState(""), [search, setSearch] = useState("");
  const products = useRead<Page<Product>>(supplierId ? `/products?supplier_id=${encodeURIComponent(supplierId)}&page=${page}&limit=10${query ? `&q=${encodeURIComponent(query)}` : ""}${buyerCompanyId ? `&buyer_company_id=${encodeURIComponent(buyerCompanyId)}` : ""}` : null);
  const [details, setDetails] = useState<Record<string, Product>>({}), [error, setError] = useState("");
  const productIds = items.map(item => item.product_id).join(",");
  useEffect(() => {
    let active = true;
    setError("");
    setDetails({});
    const ids = Array.from(new Set(productIds.split(",").filter(Boolean)));
    Promise.all(ids.map(id => api<Product>(`/products/${encodeURIComponent(id)}${buyerCompanyId ? `?buyer_company_id=${encodeURIComponent(buyerCompanyId)}` : ""}`))).then(values => {
      if (active) setDetails(Object.fromEntries(values.map(value => [value.id, value])));
    }).catch(error => { if (active) setError(message(error)); });
    return () => { active = false; };
  }, [productIds, buyerCompanyId]);
  function update(index: number, patch: Partial<Line>) { onChange(items.map((line, i) => i === index ? { ...line, ...patch } : line)); }
  return <div className="p2-stack p2-line-editor">
    {error && <Notice tone="error">{error} Product availability will be checked when saving.</Notice>}
    {items.map((line, index) => {
      const product = details[line.product_id];
      return <fieldset key={`${line.product_id}-${index}`} className="p2-line"><legend>{product?.name ?? line.name ?? `Requested product ${index + 1}`}</legend>
        {product && <p className="field-hint">SKU {product.sku}. Minimum {product.rules?.moq ?? "checked on save"}; pack size {product.rules?.pack_size ?? "checked on save"} {product.unit}.</p>}
        <div className="p2-form-grid"><Field label={`Quantity for ${product?.name ?? `line ${index + 1}`}`} required type="number" min="0.0001" step="0.0001" value={line.quantity} onChange={event => update(index, { quantity: event.target.value })} />
          {prices && <Field label={`Negotiated unit price (INR), line ${index + 1}`} required type="number" min="0" step="0.0001" value={line.unit_price ?? ""} onChange={event => update(index, { unit_price: event.target.value })} />}
          {product ? Object.entries(product.allowed_options).map(([key, options]) => <Select key={key} label={product.schema?.definitions[key]?.label ?? key.replaceAll("_", " ")} required={product.schema?.definitions[key]?.required} value={line.configuration[key] ?? ""} onChange={event => {
            const configuration = { ...line.configuration };
            if (event.target.value) configuration[key] = event.target.value; else delete configuration[key];
            update(index, { configuration });
          }}><option value="">{product.schema?.definitions[key]?.required ? "Choose an option" : "Not specified (optional)"}</option>{options.map(option => <option key={option}>{option}</option>)}</Select>) : <Configuration value={line.configuration} />}
        </div>
        {!fixedProducts && <button className="text-button" type="button" onClick={() => onChange(items.filter((_, i) => i !== index))}>Remove line {index + 1}</button>}
      </fieldset>;
    })}
    {!fixedProducts && supplierId && <div className="p2-stack">
      <div className="p2-inline"><Field label="Find this supplier’s products" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); setPage(1); setQuery(search.trim()); } }} /><button type="button" className="button button-secondary" onClick={() => { setPage(1); setQuery(search.trim()); }}>Search products</button></div>
      {products.error && <Notice tone="error">{products.error}</Notice>}
      {!products.data && !products.error && <Loading />}
      {products.data?.items.length === 0 && <Notice>No published products match this supplier and search. Try a different search or choose another supplier.</Notice>}
      {items.length >= 50 && <Notice>An RFQ supports up to 50 configured product lines. Remove a line before adding another.</Notice>}
      {products.data && <><Select label="Add a configured product" value="" disabled={items.length >= 50} onChange={event => {
        const product = products.data?.items.find(item => item.id === event.target.value);
        if (product) onChange([...items, { product_id: product.id, name: product.name, quantity: "1", configuration: {} }]);
      }}><option value="">Choose a product to add</option>{products.data.items.map(product => <option key={product.id} value={product.id}>{product.name} ({product.sku})</option>)}</Select><Pagination data={products.data} onPage={setPage} /></>}
    </div>}
  </div>;
}

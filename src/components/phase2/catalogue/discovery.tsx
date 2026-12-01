"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { Page } from "../../workspace/api";
import { downloadFile } from "../../workspace/api";
import { ActionForm, Empty, Field, Notice, Panel, Table } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { Configuration, Feedback, money, Pagination, PriceSummary, Products, ReadState, root, SelectField, useCommand, useRead } from "./shared";
import type { Category, Definitions, Detail, Line, Price, Supplier } from "./shared";
import { SaveItem } from "./saved-lists";
import { attributeFilter, cataloguePage, pageCount, previewInput } from "./contracts";
import { ProductVisual } from "./product-visual";

function CategoryFilter({ read, value, onChange }: {
  read: ReturnType<typeof useRead<Category[]>>; value: string; onChange: (value: string) => void;
}) {
  return <div className="p2-category-filter">
    <SelectField label="Category" empty={read.loading ? "Loading categories…" : "All categories"} value={value} onChange={onChange} disabled={read.loading || !!read.error} options={(read.data ?? []).map(item => ({ value: item.id, label: item.name }))} />
    {read.error && <p className="p2-filter-error" role="alert">Categories unavailable. <button type="button" className="button button-secondary" onClick={read.reload}>Retry categories</button></p>}
  </div>;
}

export function Browse({ company, supplier }: { company?: string; supplier?: string }) {
  const params = useSearchParams(), router = useRouter();
  const category = params.get("category_id") ?? "", q = params.get("q") ?? "";
  const [search, setSearch] = useState(q);
  useEffect(() => setSearch(q), [q]);
  const page = cataloguePage(params.get("page"));
  const categories = useRead<Category[]>("/categories");
  const categoryRead = useRead<{ schema: { definitions: Definitions } }>(category ? `/categories/${category}` : null);
  const filters = new URLSearchParams({ page: String(page), limit: "12" });
  if (company) filters.set("buyer_company_id", company);
  if (category) filters.set("category_id", category);
  if (q) filters.set("q", q);
  if (supplier) filters.set("supplier_id", supplier);
  const attributes = params.get("attributes");
  if (attributes) filters.set("attributes", attributes);
  const products = useRead<Page<Detail>>(`/products?${filters}`);
  usePageRecovery(products.data, page, `${root(company)}/${supplier ? `suppliers/${supplier}` : "catalogue"}`, params.toString());
  const selected = attributeFilter(attributes);
  function update(values: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    next.delete("page");
    Object.entries(values).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    router.replace(`${root(company)}/${supplier ? `suppliers/${supplier}` : "catalogue"}?${next}`, { scroll: false });
  }
  return <div className="p2-stack"><form className="p2-discovery-toolbar" onSubmit={event => { event.preventDefault(); update({ q: search.trim() }); }}>
      <Field label="Search products" type="search" value={search} onChange={event => setSearch(event.target.value)} maxLength={100} />
      <CategoryFilter read={categories} value={category} onChange={value => update({ category_id: value, attributes: "" })} />
      <button className="button button-primary" type="submit">Search</button>
      {(q || category || attributes) && <button type="button" className="button button-secondary" onClick={() => { setSearch(""); update({ q: "", category_id: "", attributes: "" }); }}>Clear filters</button>}
    </form>
    {category && <details key={category} className="p2-attribute-filters"><summary>Product filters{Object.keys(selected).length ? ` (${Object.keys(selected).length} active)` : ""}</summary><div className="p2-attribute-content"><ReadState read={categoryRead}><div className="p2-fields">{Object.entries(categoryRead.data?.schema.definitions ?? {}).map(([key, definition]) => <SelectField key={key} label={definition.label} empty="Any option" value={selected[key] ?? ""} options={definition.values.map(value => ({ value, label: value }))} onChange={value => {
       const next = { ...selected }; if (value) next[key] = value; else delete next[key]; update({ attributes: Object.keys(next).length ? JSON.stringify(next) : "" });
    }} />)}</div>{categoryRead.data && !Object.keys(categoryRead.data.schema.definitions).length && <p>No additional filters for this category.</p>}</ReadState>
      {!!Object.keys(selected).length && <button type="button" className="button button-secondary" onClick={() => update({ attributes: "" })}>Reset product filters</button>}
    </div></details>}
    <ReadState read={products}>{products.data && <><p>{products.data.total} products found</p><Products items={products.data.items} company={company} categories={categories.data ?? undefined} /><Pagination page={page} pages={pageCount(products.data)} onChange={value => update({ page: String(value) })} /></>}</ReadState>
  </div>;
}

export function ProductDetail({ company, id }: { company?: string; id: string }) {
  const read = useRead<Detail>(`/products/${id}${company ? `?buyer_company_id=${encodeURIComponent(company)}` : ""}`);
  return <ReadState read={read}>{read.data && <ConfiguredProduct company={company} product={read.data} />}</ReadState>;
}
function ConfiguredProduct({ company, product }: { company?: string; product: Detail }) {
  const [configuration, setConfiguration] = useState<Record<string, string>>({}), [quantity, setQuantity] = useState(product.rules.moq);
  const [preview, setPreview] = useState<{ fingerprint: string; price: Price } | null>(null);
  const command = useCommand();
  const [downloadError, setDownloadError] = useState("");
  const supplier = useRead<Supplier>(`/suppliers/${product.supplier_id}`);
  const categories = useRead<Category[]>("/categories");
  const line: Line = { product_id: product.id, quantity, configuration };
  const fingerprint = JSON.stringify(line), current = preview?.fingerprint === fingerprint ? preview.price : null;
  return <div className="p2-stack"><WorkspaceLink href={`${root(company)}/catalogue`}>Back to catalogue</WorkspaceLink><div className="p2-detail-grid">
    <Panel title={product.name} description={product.description}><ProductVisual name={product.name} categorySlug={categories.data?.find(category => category.id === product.category_id)?.slug} fileId={product.media.find(file => file.compliance_type === null)?.file_id} buyerCompanyId={company} /><p>SKU {product.sku}</p><ReadState read={supplier}>{supplier.data && <WorkspaceLink href={`${root(company)}/suppliers/${product.supplier_id}`}>{supplier.data.public_name}</WorkspaceLink>}</ReadState>
      <dl className="p2-totals"><dt>Minimum order</dt><dd>{product.rules.moq} {product.unit}</dd><dt>Pack size</dt><dd>{product.rules.pack_size}</dd><dt>Lead time</dt><dd>{product.rules.lead_time_days} days</dd><dt>Tax</dt><dd>{product.tax_bps / 100}% {product.tax_inclusive ? "included in listed prices" : "added to listed prices"}</dd></dl>
      <Table caption="Quantity pricing" headers={["Minimum quantity", "Listed unit price"]}>{product.tiers.map(tier => <tr key={tier.min_quantity}><td>{tier.min_quantity}</td><td>{money(tier.unit_price)}</td></tr>)}</Table><p>Option adjustments may change listed unit prices.</p>
      {!!product.media.length && <div className="p2-stack"><h3>Public product files</h3>{product.media.map((file, index) => <button key={file.file_id} className="button button-secondary" onClick={async () => {
        setDownloadError("");
        try { await downloadFile(file.file_id, `product-file-${index + 1}`, company); } catch (error) { setDownloadError(error instanceof Error ? error.message : "Download failed. Try again."); }
      }}>Download {file.compliance_type ?? `product image ${index + 1}`}</button>)}</div>}
    </Panel>
    <Panel title="Configure your order"><ActionForm submit="Review current price" disabled={command.busy} successMessage="Current indicative price loaded." onSave={async () => {
      const result = await command.run<Price>("/pricing/preview", "POST", previewInput(line, company), undefined, "");
      if (result) setPreview({ fingerprint, price: result }); else throw new Error("Price preview could not be loaded. Review the error below.");
    }}><Configuration product={product} value={configuration} onChange={setConfiguration} /><Field label={`Quantity (${product.unit})`} type="number" min={product.rules.moq} step="any" hint={`Minimum ${product.rules.moq}. Use a multiple of ${product.rules.pack_size}.`} value={quantity} onChange={event => setQuantity(event.target.value)} required /></ActionForm>
      <Feedback command={command} />{downloadError && <Notice tone="error">{downloadError}</Notice>}
      {current ? <><PriceSummary price={current} /><Notice>Indicative pricing only. Delivery is calculated in the supplier quotation. No stock is reserved.</Notice>{current.in_stock === false && <Notice tone="error">The requested quantity is not currently available.</Notice>}{company ? <button className="button button-primary" disabled={command.busy || current.in_stock === false} onClick={() => command.run("/cart/items", "POST", { ...line, buyer_id: company }, undefined, "Configured quantity saved to your cart.")}>Add to cart</button> : <WorkspaceLink className="button button-primary" href={`/login?returnTo=${encodeURIComponent(`/catalogue/${product.id}`)}`}>Sign in to purchase</WorkspaceLink>}</> : <p>Choose options and quantity, then review the current price before adding to cart.</p>}
      <div className="p2-actions">{company ? <><WorkspaceLink href={`${root(company)}/cart`}>View cart</WorkspaceLink><WorkspaceLink href={`${root(company)}/rfqs/new?product_id=${product.id}&supplier_id=${product.supplier_id}`}>Request a quotation</WorkspaceLink></> : <WorkspaceLink href={`/login?returnTo=${encodeURIComponent(`/catalogue/${product.id}`)}`}>Sign in to request a quotation</WorkspaceLink>}</div><SaveItem company={company} productId={product.id} />
    </Panel></div></div>;
}

export function Suppliers({ company, id }: { company?: string; id?: string }) {
  const params = useSearchParams(), router = useRouter();
  const category = params.get("category_id") ?? "", page = cataloguePage(params.get("page"));
  function update(values: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    next.delete("page");
    Object.entries(values).forEach(([key, value]) => value ? next.set(key, value) : next.delete(key));
    router.replace(`${root(company)}/suppliers?${next}`, { scroll: false });
  }
  const categories = useRead<Category[]>("/categories");
  const read = useRead<Page<Supplier>>(!id ? `/suppliers?page=${page}&limit=12${category ? `&category_id=${category}` : ""}` : null);
  const detail = useRead<Supplier>(id ? `/suppliers/${id}` : null);
  usePageRecovery(read.data, page, `${root(company)}/suppliers`, params.toString());
  if (id) return <ReadState read={detail}>{detail.data && <div className="p2-stack"><Panel className="p2-supplier-profile" title={detail.data.public_name} description={detail.data.description}>{categories.data && <p>{detail.data.category_ids.map(value => categories.data?.find(item => item.id === value)?.name).filter(Boolean).join(", ")}</p>}<SaveItem company={company} supplierId={id} /></Panel><Browse company={company} supplier={id} /></div>}</ReadState>;
  return <div className="p2-stack"><div className="p2-discovery-toolbar p2-supplier-toolbar"><CategoryFilter read={categories} value={category} onChange={value => update({ category_id: value })} />{category && <button type="button" className="button button-secondary" onClick={() => update({ category_id: "" })}>Clear filter</button>}</div><ReadState read={read}>{read.data?.items.length ? <><div className="p2-supplier-list">{read.data.items.map(supplier => <Panel key={supplier.company_id} title={supplier.public_name} description={supplier.description}><WorkspaceLink href={`${root(company)}/suppliers/${supplier.company_id}`}>View supplier and products</WorkspaceLink></Panel>)}</div><Pagination page={page} pages={pageCount(read.data)} onChange={value => update({ page: String(value) })} /></> : <Empty title="No suppliers found">Try a different category.</Empty>}</ReadState></div>;
}

function usePageRecovery(data: { page: number; total: number; limit: number } | null, page: number, path: string, query: string) {
  const router = useRouter();
  useEffect(() => {
    if (!data || data.page !== page || page <= pageCount(data)) return;
    const next = new URLSearchParams(query);
    const last = pageCount(data);
    if (last === 1) next.delete("page"); else next.set("page", String(last));
    router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
  }, [data, page, path, query, router]);
}

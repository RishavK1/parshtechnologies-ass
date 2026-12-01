"use client";

import { useState } from "react";
import { WorkspaceLink as Link } from "../../workspace/navigation";
import { api } from "../../workspace/api";
import type { Membership, Page, Profile } from "../../workspace/api";
import { ActionForm, Confirmation, Empty, Field, Notice, Panel, Status, Table } from "../../workspace/ui";
import { Pagination } from "../../workspace/business-settings";
import { Check, ReadState, Select, TextArea, useSupplierRead } from "./common";
import type { Category, Product } from "./model";
import { taxBasisPoints } from "./model";
import { ProductEditor } from "./product-editor";
import { ProductInventory } from "./inventory";
import "./supplier.css";

type SupplierProps = { company: Membership; profile: Profile; section: string; segments: string[] };

export function SupplierTools(props: SupplierProps) {
  return <div className="p2-supplier-view"><SupplierContent {...props} /></div>;
}
function SupplierContent({ company, profile, section, segments }: SupplierProps) {
  if (company.kind !== "supplier" || (company.role !== "owner" && !profile.is_admin)) return <Notice title="Business owner access required">Supplier catalogue, profile, delivery and stock tools are available to business owners only.</Notice>;
  if (company.company_status !== "active") return <Notice tone="error">This business is suspended. Supplier changes are unavailable.</Notice>;
  if (section === "supplier-profile") return <SupplierProfile key={company.company_id} company={company} />;
  if (section === "delivery") return <DeliveryTerms key={company.company_id} company={company} />;
  if (section === "inventory") return segments[0] ? <InventoryDetail key={segments[0]} company={company} productId={segments[0]} /> : <ProductList key={company.company_id} company={company} inventory />;
  if (section === "products") {
    if (segments[0] === "new") return <ProductEditor key={`${company.company_id}-new`} company={company} />;
    if (segments[0]) return <ProductEditor key={segments[0]} company={company} productId={segments[0]} />;
    return <ProductList key={company.company_id} company={company} />;
  }
  return <Notice tone="error">This supplier tool is unavailable.</Notice>;
}

function SupplierProfile({ company }: { company: Membership }) {
  const path = `/supplier/profile?company_id=${company.company_id}`;
  const read = useSupplierRead<{ public_name: string; description: string; category_ids: string[] }>(path);
  const categories = useSupplierRead<Category[]>("/categories");
  if (!read.data || !categories.data) return <ReadState error={read.error || categories.error} retry={() => { read.reload(); categories.reload(); }} />;
  return <div className="p2-supplier-form"><Panel title="Public supplier profile" description="These details describe your business in the supplier directory. Legal and tax details are managed separately." action={company.verification_status === "approved" ? <Link className="text-button" href={`/suppliers/${company.company_id}`}>View public profile</Link> : undefined}>
    {company.verification_status !== "approved" && <Notice>Your profile becomes public only when your business is approved and active.</Notice>}
    <ActionForm onSave={async form => {
      await api(path, { method: "PATCH", body: { public_name: form.get("public_name"), description: form.get("description"), category_ids: form.getAll("category_ids") } });
    }}><Field label="Public business name" name="public_name" defaultValue={read.data.public_name} required maxLength={160} />
      <TextArea label="Business description" name="description" defaultValue={read.data.description} maxLength={5000} rows={5} />
      <fieldset className="p2-fieldset"><legend>Categories supplied</legend><div className="p2-check-list">{categories.data.map(category => <Check key={category.id} name="category_ids" value={category.id} defaultChecked={read.data!.category_ids.includes(category.id)}>{category.name}</Check>)}</div></fieldset>
    </ActionForm>
  </Panel></div>;
}
function DeliveryTerms({ company }: { company: Membership }) {
  const read = useSupplierRead<{ delivery_fee: string; delivery_tax_bps: number }>(`/supplier/terms?company_id=${company.company_id}`);
  if (!read.data) return <ReadState error={read.error} retry={read.reload} />;
  return <div className="p2-supplier-form"><Panel title="Delivery charges" description="A fixed delivery charge is disclosed in new checkout terms. This does not book a courier or change existing accepted terms.">
    <ActionForm onSave={async form => { await api("/supplier/terms", { method: "PUT", body: { supplier_id: company.company_id, delivery_fee: form.get("delivery_fee"), delivery_tax_bps: taxBasisPoints(form.get("delivery_tax")) } }); }}>
      <Field label="Delivery charge (INR, excluding tax)" name="delivery_fee" defaultValue={read.data.delivery_fee} required inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,2})?" hint="Use up to two decimal places. Enter 0 for no delivery charge." />
      <Field label="Delivery tax (%)" name="delivery_tax" defaultValue={read.data.delivery_tax_bps / 100} inputMode="decimal" required hint="0 to 100%, up to two decimal places." />
    </ActionForm>
  </Panel></div>;
}

function ProductList({ company, inventory = false }: { company: Membership; inventory?: boolean }) {
  const [page, setPage] = useState(1), [state, setState] = useState(""), [archive, setArchive] = useState<Product | null>(null);
  const read = useSupplierRead<Page<Product>>(`/supplier/products?company_id=${company.company_id}&page=${page}&limit=20${state ? `&state=${state}` : ""}`);
  const categories = useSupplierRead<Category[]>("/categories");
  const base = `/workspaces/${company.company_id}`;
  return <div className="settings-stack"><Panel title={inventory ? "Product stock" : "Your products"} description={inventory ? "Open a product to inspect balances, reserved quantities and audited adjustments." : "Save products as drafts, complete their pricing and compliance, then publish."} action={!inventory && <Link className="button button-primary" href={`${base}/products/new`}>Add product</Link>}>
    <Select label="Product state" value={state} onChange={event => { setState(event.target.value); setPage(1); }}><option value="">All states</option><option value="draft">Draft</option><option value="published">Published</option><option value="archived">Archived</option></Select>
    {!read.data ? <ReadState error={read.error} retry={read.reload} /> : !read.data.items.length ? <Empty title="No matching products">{state ? "Choose another state to see more products." : "Add a product draft to start your catalogue."}</Empty> : <>
      <Table caption={inventory ? "Products and inventory modes" : "Supplier catalogue"} headers={["Product", "Category", "State", inventory ? "Stock tracking" : "Readiness", "Actions"]}>{read.data.items.map(product => <tr key={product.id}>
        <td><div className="table-lines"><strong>{product.name}</strong><small>{product.sku}</small></div></td>
        <td>{categories.data?.find(category => category.id === product.category_id)?.name ?? "Category unavailable"}</td><td><Status value={product.state} /></td>
        <td>{inventory ? product.inventory_mode === "none" ? "Not tracked" : product.inventory_mode === "product" ? "Per product" : "Per configuration" : product.state === "published" ? "Published" : "Review pricing and compliance"}</td>
        <td><div className="table-actions"><Link className="text-button" href={`${base}/${inventory ? "inventory" : "products"}/${product.id}${inventory ? "" : "/edit"}`}>{inventory ? "View stock" : "Edit"}</Link>
          {!inventory && product.state === "published" && company.verification_status === "approved" && <Link className="text-button" href={`/catalogue/${product.id}`}>Public preview</Link>}
          {!inventory && product.state !== "archived" && <button className="text-button" type="button" onClick={() => setArchive(product)}>Archive</button>}</div></td>
      </tr>)}</Table><Pagination data={read.data} onPage={setPage} />
    </>}
  </Panel><Confirmation open={!!archive} title="Archive product?" label="Archive product" onCancel={() => setArchive(null)} onConfirm={async () => { await api(`/supplier/products/${archive!.id}/archive`, { method: "POST" }); read.reload(); }}><p>{archive?.name} will no longer be available for new purchases. Existing order history is retained.</p></Confirmation></div>;
}
function InventoryDetail({ company, productId }: { company: Membership; productId: string }) {
  const read = useSupplierRead<Product>(`/supplier/products/${encodeURIComponent(productId)}`);
  if (!read.data) return <ReadState error={read.error} retry={read.reload} />;
  if (read.data.supplier_id !== company.company_id) return <Notice tone="error">This product does not belong to the active business.</Notice>;
  return <div className="settings-stack"><Link className="text-button" href={`/workspaces/${company.company_id}/inventory`}>Back to stock</Link><ProductInventory product={read.data} /></div>;
}

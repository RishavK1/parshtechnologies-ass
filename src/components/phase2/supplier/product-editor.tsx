"use client";

import { useId, useRef, useState } from "react";
import { WorkspaceLink as Link } from "../../workspace/navigation";
import { api, RequestError } from "../../workspace/api";
import type { Membership } from "../../workspace/api";
import { ActionForm, Confirmation, Field, Notice, Panel, Status } from "../../workspace/ui";
import { Check, ReadState, Select, TextArea, useSupplierRead } from "./common";
import type { Category, CategoryDetail, Product, ProductFile, Tier } from "./model";
import { skuPattern, taxBasisPoints } from "./model";
import { ProductInventory } from "./inventory";
import { ProductFiles } from "./product-files";
import { requestNavigation } from "../../workspace/guard";

const tabs = ["Product details", "Pricing", "Files", "Stock", "Publication"] as const;
type Tab = typeof tabs[number];

export function ProductEditor({ company, productId }: { company: Membership; productId?: string }) {
  const [created, setCreated] = useState<Product | null>(null);
  const id = productId ?? created?.id;
  const read = useSupplierRead<Product>(id ? `/supplier/products/${id}` : null);
  const [tab, setTab] = useState<Tab>("Product details");
  const [savedMessage, setSavedMessage] = useState("");
  const product = id ? read.data ?? created : null;
  const tabId = useId();
  if (id && read.error) return <ReadState error={read.error} retry={read.reload} />;
  if (productId && !read.data) return <ReadState error={read.error} retry={read.reload} />;
  if (product && product.supplier_id !== company.company_id) return <Notice tone="error">This product does not belong to the active business.</Notice>;
  return <div className="settings-stack p2-supplier-editor">
    <div className="p2-toolbar"><Link className="text-button" href={`/workspaces/${company.company_id}/products`}>Back to products</Link>{product && <Status value={product.state} />}</div>
    {savedMessage && <Notice tone="success">{savedMessage}</Notice>}
    {id && read.error && <Notice tone="error">{read.error} Reload the product before making further changes.</Notice>}
    <div className="p2-tabs" role="tablist" aria-label="Product editor sections">{tabs.map((label, index) => <button key={label} id={`${tabId}-tab-${index}`} role="tab" type="button" aria-selected={tab === label} aria-controls={`${tabId}-panel`} tabIndex={tab === label ? 0 : -1} disabled={!id && index > 0} onClick={async () => {
      if (tab !== label && await requestNavigation()) setTab(label);
    }} onKeyDown={async event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : (index + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      if (!id && next > 0) return;
      if (await requestNavigation()) { setTab(tabs[next]); document.getElementById(`${tabId}-tab-${next}`)?.focus(); }
    }}>{label}</button>)}</div>
    <div id={`${tabId}-panel`} role="tabpanel" aria-labelledby={`${tabId}-tab-${tabs.indexOf(tab)}`}>
      {tab === "Product details" && <ProductDetails key={product?.id ?? "new"} product={product} company={company} onSaved={result => { setCreated(result); setSavedMessage("Product details saved as a draft. Pricing, files and stock are saved separately."); read.reload(); }} />}
      {tab === "Pricing" && product && <ProductPricing product={product} />}
      {tab === "Files" && product && <ProductFiles product={product} onChanged={read.reload} />}
      {tab === "Stock" && product && <ProductInventory product={product} />}
      {tab === "Publication" && product && <Publication company={company} product={product} onChanged={read.reload} />}
    </div>
  </div>;
}

function ProductDetails({ company, product, onSaved }: { company: Membership; product: Product | null; onSaved: (product: Product) => void }) {
  const categories = useSupplierRead<Category[]>("/categories");
  const [categoryId, setCategoryId] = useState(product?.category_id ?? "");
  return <div className="p2-supplier-form"><Panel title={product ? `Edit ${product.name}` : "New product draft"} description="Draft details are separate from publication. Editing a published product returns it to draft.">
    <Notice>Stock must be cleared before changing units, stock tracking or configuration rules. The server checks current held and on-hand stock.</Notice>
    {!categories.data ? <ReadState error={categories.error} retry={categories.reload} /> : <><Select label="Category" value={categoryId} onChange={async event => {
      const next = event.target.value;
      if (categoryId && !await requestNavigation({ title: "Change product category?", description: "Unsaved product details, option selections and configuration edits will be discarded. Saved product details remain unchanged until you save the new draft.", cancelLabel: "Keep current category", confirmLabel: "Change category" })) return;
      setCategoryId(next);
    }}><option value="">Choose a category</option>{categories.data.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</Select>
      {categoryId && <CategoryProductForm key={categoryId} categoryId={categoryId} product={product} company={company} onSaved={onSaved} />}
    </>}
  </Panel></div>;
}

function CategoryProductForm({ categoryId, product, company, onSaved }: { categoryId: string; product: Product | null; company: Membership; onSaved: (product: Product) => void }) {
  const category = useSupplierRead<CategoryDetail>(`/categories/${categoryId}`);
  if (!category.data) return <ReadState error={category.error} retry={category.reload} />;
  return <DraftForm category={category.data} product={product} company={company} onSaved={onSaved} />;
}

function DraftForm({ category, product, company, onSaved }: { category: CategoryDetail; product: Product | null; company: Membership; onSaved: (product: Product) => void }) {
  const sameCategory = product?.category_id === category.id;
  const [options, setOptions] = useState<Record<string, string[]>>(sameCategory ? product.allowed_options : {});
  const [adjustments, setAdjustments] = useState<Record<string, Record<string, string>>>(sameCategory ? product.option_adjustments : {});
  const [excluded, setExcluded] = useState<Record<string, string>[]>(sameCategory ? product.excluded_combinations : []);
  const stale = sameCategory && product.schema_id !== category.schema.id;
  const [migrate, setMigrate] = useState(false);
  const pendingCreation = useRef<Product | null>(null);
  const [creationUncertain, setCreationUncertain] = useState(false);
  const latestOptions = Object.fromEntries(Object.entries(options).filter(([key]) => category.schema.definitions[key]).map(([key, values]) => [key, values.filter(value => category.schema.definitions[key].values.includes(value))]).filter(([, values]) => values.length));
  function toggle(key: string, value: string, checked: boolean) {
    const values = checked ? [...(options[key] ?? []), value] : (options[key] ?? []).filter(item => item !== value);
    setOptions(current => { const next = { ...current }; if (values.length) next[key] = values; else delete next[key]; return next; });
    if (!checked) {
      setAdjustments(current => { const next = { ...current, [key]: { ...current[key] } }; delete next[key][value]; return next; });
      setExcluded(current => current.filter(combination => combination[key] !== value));
    }
  }
  return <ActionForm changeKey={JSON.stringify({ options, excluded, adjustments, migrate })} submit={product ? "Save product draft" : "Create product draft"} disabled={(stale && !migrate) || creationUncertain} onSave={async form => {
    if (creationUncertain) throw new Error("The previous create result is unknown. Check your product list by SKU before trying again.");
    const configured = stale && migrate ? latestOptions : options;
    for (const [key, definition] of Object.entries(category.schema.definitions)) if (definition.required && !configured[key]?.length) throw new Error(`Choose at least one option for ${definition.label}.`);
    const cleanAdjustments = Object.fromEntries(Object.entries(adjustments).filter(([key]) => configured[key]).map(([key, values]) => [key, Object.fromEntries(Object.entries(values).filter(([value, amount]) => configured[key].includes(value) && amount !== ""))]));
    const cleanExcluded = excluded.filter(combination => Object.keys(combination).length > 0);
    if (cleanExcluded.length !== excluded.length) throw new Error("Choose at least one attribute in each excluded combination, or remove the empty row.");
    const body = {
      category_id: category.id, schema_id: category.schema.id, sku: form.get("sku"), name: form.get("name"), description: form.get("description"),
      unit: form.get("unit"), allowed_options: configured, excluded_combinations: cleanExcluded, option_adjustments: cleanAdjustments,
      moq: form.get("moq") || null, pack_size: form.get("pack_size") || null, lead_time_days: form.get("lead_time_days") === "" ? null : Number(form.get("lead_time_days")),
      tax_bps: taxBasisPoints(form.get("tax")), tax_inclusive: form.has("tax_inclusive"), inventory_mode: form.get("inventory_mode"),
    };
    // A create is not replayed automatically: unlike stock, this route has no request-key contract.
    if (!product && !pendingCreation.current) {
      try { pendingCreation.current = await api<Product>("/supplier/products", { method: "POST", body: { ...body, supplier_id: company.company_id, currency: "INR" } }); }
      catch (err) { if (!(err instanceof RequestError && err.status >= 400 && err.status < 500)) setCreationUncertain(true); throw err; }
      onSaved(pendingCreation.current); return;
    }
    const id = product?.id ?? pendingCreation.current!.id;
    // There is no version precondition API; detect changes before writing, without promising atomic locking.
    if (product) {
      const latest = await api<Product>(`/supplier/products/${id}`);
      if (latest.updated_at !== product.updated_at || latest.state !== product.state) throw new Error("This product changed since it was opened. Return to the product list and reopen it before saving. Your unsaved fields are retained here.");
    }
    onSaved(await api<Product>(`/supplier/products/${id}`, { method: "PATCH", body }));
  }}>
    {stale && <Notice title="Category schema has changed">This product uses an older schema. Review the current fields below. Unsupported options will be removed only after you select the migration checkbox and save.<Check checked={migrate} onChange={event => { setMigrate(event.target.checked); if (event.target.checked) { setOptions(latestOptions); setExcluded([]); setAdjustments({}); } }}>Use current schema version {category.schema.version} and reset exclusions and price adjustments</Check></Notice>}
    {creationUncertain && <Notice tone="error">The create result is unknown. Check the catalogue for this SKU before creating another draft. This form will not repeat the write.</Notice>}
    <Field label="SKU" name="sku" defaultValue={product?.sku ?? ""} required maxLength={80} pattern={skuPattern} />
    <Field label="Product name" name="name" defaultValue={product?.name ?? ""} required maxLength={160} />
    <TextArea label="Product description" name="description" defaultValue={product?.description ?? ""} maxLength={10000} rows={5} />
    <Select label="Sales unit" name="unit" defaultValue={product?.unit ?? "piece"}>{["piece", "kg", "g", "litre", "metre", "pack", "box"].map(unit => <option key={unit}>{unit}</option>)}</Select>
    <h3>Configuration and price adjustments</h3><p className="field-hint">Choose the options buyers can order. Adjustments are non-negative INR amounts added per sales unit. No adjustment means no extra charge.</p>
    {Object.entries(category.schema.definitions).map(([key, definition]) => <fieldset key={key} className="p2-fieldset"><legend>{definition.label}{definition.required ? " (required)" : " (optional)"}</legend>
      <div className="p2-option-list">{definition.values.map(value => <div className="p2-option-row" key={value}><Check checked={options[key]?.includes(value) ?? false} onChange={event => toggle(key, value, event.target.checked)}>{value}</Check>{options[key]?.includes(value) && <Field label={`${definition.label}: ${value} extra INR per unit`} inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" value={adjustments[key]?.[value] ?? ""} onChange={event => setAdjustments(current => ({ ...current, [key]: { ...current[key], [value]: event.target.value } }))} />}</div>)}</div>
    </fieldset>)}
    {!Object.keys(category.schema.definitions).length && <p>This category has no configurable attributes.</p>}
    <fieldset className="p2-fieldset"><legend>Excluded combinations</legend><p className="field-hint">Each row blocks matching selections. Leave an attribute unselected to match any value for that attribute.</p>
      {excluded.map((combination, index) => <fieldset className="p2-fieldset" key={index}><legend>Excluded combination {index + 1}</legend>{Object.entries(options).map(([key, values]) => <Select key={key} label={category.schema.definitions[key]?.label ?? key} value={combination[key] ?? ""} onChange={event => setExcluded(current => current.map((entry, row) => { if (row !== index) return entry; const next = { ...entry }; if (event.target.value) next[key] = event.target.value; else delete next[key]; return next; }))}><option value="">Any value</option>{values.map(value => <option key={value}>{value}</option>)}</Select>)}<button className="text-button" type="button" onClick={() => setExcluded(current => current.filter((_, row) => row !== index))}>Remove combination {index + 1}</button></fieldset>)}
      <button className="button button-secondary" type="button" disabled={excluded.length >= 100 || !Object.keys(options).length} onClick={() => setExcluded(current => [...current, {}])}>Exclude a combination</button>
    </fieldset>
    <h3>Ordering rules</h3><p className="field-hint">Leave an override blank to use the current category default. Required compliance: {category.rules.required_compliance.join(", ") || "None"}.</p>
    <Field label="Minimum order quantity override" name="moq" defaultValue={product?.moq ?? ""} inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" hint={`Category default: ${category.rules.moq}`} />
    <Field label="Pack size override" name="pack_size" defaultValue={product?.pack_size ?? ""} inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" hint={`Category default: ${category.rules.pack_size}`} />
    <Field label="Lead time override (days)" name="lead_time_days" defaultValue={product?.lead_time_days ?? ""} type="number" min={0} max={3650} step={1} hint={`Category default: ${category.rules.lead_time_days} days`} />
    <h3>Tax and inventory</h3><Field label="Product tax (%)" name="tax" defaultValue={(product?.tax_bps ?? 0) / 100} required inputMode="decimal" hint="0 to 100%, up to two decimal places." />
    <Check name="tax_inclusive" defaultChecked={product?.tax_inclusive ?? false}>Tier prices include product tax</Check>
    <Select label="Stock tracking" name="inventory_mode" defaultValue={product?.inventory_mode ?? "none"}><option value="none">Not tracked</option><option value="product">One balance for the product</option><option value="configuration">Separate balance for each configuration</option></Select>
    <Notice>Saving details does not save price tiers or file attachments. Review each section before publishing. Concurrent edits are checked before saving, but the API does not provide an atomic version precondition.</Notice>
  </ActionForm>;
}

function ProductPricing({ product }: { product: Product }) {
  const read = useSupplierRead<Tier[]>(`/supplier/products/${product.id}/tiers`);
  if (!read.data) return <ReadState error={read.error} retry={read.reload} />;
  return <PricingForm product={product} initial={read.data} />;
}
function PricingForm({ product, initial }: { product: Product; initial: Tier[] }) {
  const [tiers, setTiers] = useState<Tier[]>(initial.length ? initial : [{ min_quantity: "", unit_price: "" }]);
  const baseline = useRef(initial);
  const canonical = (rows: Tier[]) => {
    const decimal = (value: string) => value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
    return JSON.stringify(rows.map(tier => ({ min_quantity: decimal(tier.min_quantity), unit_price: decimal(tier.unit_price) })).sort((a, b) => a.min_quantity.localeCompare(b.min_quantity)));
  };
  return <div className="p2-supplier-form"><Panel title="Quantity pricing" description={`All prices are INR per ${product.unit}, ${product.tax_inclusive ? "including" : "excluding"} product tax. Save replaces the entire schedule.`}>
    <ActionForm changeKey={JSON.stringify(tiers)} submit="Save price tiers" onSave={async () => {
      const path = `/supplier/products/${product.id}/tiers`;
      const latest = await api<Tier[]>(path);
      if (canonical(latest) !== canonical(baseline.current)) throw new Error("Price tiers changed since this section was opened. Reopen Pricing to review the latest schedule before saving.");
      baseline.current = await api<Tier[]>(path, { method: "PUT", body: { tiers } });
    }}>
      <p className="field-hint">The first tier must cover the effective minimum order quantity. Quantity breaks must be unique and prices cannot increase at higher breaks.</p>
      {tiers.map((tier, index) => <fieldset className="p2-fieldset" key={index}><legend>Price tier {index + 1}</legend><div className="form-columns"><Field label={`Minimum quantity, tier ${index + 1}`} value={tier.min_quantity} required inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" onChange={event => setTiers(current => current.map((row, position) => position === index ? { ...row, min_quantity: event.target.value } : row))} /><Field label={`INR per ${product.unit}, tier ${index + 1}`} value={tier.unit_price} required inputMode="decimal" pattern="(0|[1-9][0-9]{0,9})(\.[0-9]{1,4})?" onChange={event => setTiers(current => current.map((row, position) => position === index ? { ...row, unit_price: event.target.value } : row))} /></div><button className="text-button" type="button" disabled={tiers.length <= 1} onClick={() => setTiers(current => current.filter((_, position) => position !== index))}>Remove tier {index + 1}</button></fieldset>)}
      <button className="button button-secondary" type="button" disabled={tiers.length >= 100} onClick={() => setTiers(current => [...current, { min_quantity: "", unit_price: "" }])}>Add price tier</button>
    </ActionForm>
  </Panel></div>;
}

function Publication({ company, product, onChanged }: { company: Membership; product: Product; onChanged: () => void }) {
  const [action, setAction] = useState<"publish" | "archive" | null>(null);
  const tiers = useSupplierRead<Tier[]>(`/supplier/products/${product.id}/tiers`);
  const files = useSupplierRead<ProductFile[]>(`/supplier/products/${product.id}/files`);
  const category = useSupplierRead<CategoryDetail>(`/categories/${product.category_id}`);
  return <Panel title="Publication review" description="Publication validates the current category schema, minimum-quantity price coverage and required compliance files.">
    <dl className="detail-list"><div><dt>Product state</dt><dd><Status value={product.state} /></dd></div><div><dt>Business verification</dt><dd><Status value={company.verification_status} /></dd></div></dl>
    {!tiers.data || !files.data || !category.data ? <ReadState error={tiers.error || files.error || category.error} retry={() => { tiers.reload(); files.reload(); category.reload(); }} /> : <>
      <ul className="p2-review-list"><li>Category schema: {product.schema_id === category.data.schema.id ? `current version ${category.data.schema.version}` : "out of date; save details using the current schema"}</li>
        <li>Effective minimum quantity: {product.moq ?? category.data.rules.moq} {product.unit}</li><li>Saved price tiers: {tiers.data.length}. The server checks quantity coverage at publication.</li>
        {category.data.rules.required_compliance.map(type => <li key={type}>{type}: {files.data!.some(file => file.compliance_type === type) ? "attached; readiness checked at publication" : "not attached"}</li>)}
        {!category.data.rules.required_compliance.length && <li>No category compliance documents required.</li>}
      </ul>
      <div className="form-actions">{product.state !== "published" && <button className="button button-primary" type="button" disabled={company.verification_status !== "approved"} onClick={() => setAction("publish")}>Publish product</button>}
        {product.state === "published" && company.verification_status === "approved" && <Link className="button button-secondary" href={`/catalogue/${product.id}`}>Public preview</Link>}
        {product.state !== "archived" && <button className="button button-secondary" type="button" onClick={() => setAction("archive")}>Archive product</button>}</div>
    </>}
    {company.verification_status !== "approved" && <Notice>Business approval is required to publish. You can continue preparing the draft.</Notice>}
    <Confirmation open={!!action} title={action === "publish" ? "Publish product?" : "Archive product?"} label={action === "publish" ? "Publish product" : "Archive product"} onCancel={() => setAction(null)} onConfirm={async () => { await api(`/supplier/products/${product.id}/${action}`, { method: "POST" }); onChanged(); }}><p>{action === "publish" ? "The server will validate your saved product details, pricing and compliance before making it available. Unsaved changes are not published." : "This removes the product from new purchases and retains its history."}</p></Confirmation>
  </Panel>;
}

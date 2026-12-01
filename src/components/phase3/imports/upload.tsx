"use client";

import { useId, useState } from "react";
import type { Membership } from "../../workspace/api";
import { requestConfirmation } from "../../workspace/confirmation";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Notice, Panel } from "../../workspace/ui";
import { allowedTypes, canUpload, importNames, readCsvFile } from "./model";
import type { ImportType, Template } from "./model";
import { ReadStatus, UncertainNotice, useImportRead, useImportWrite } from "./shared";

export function ImportUpload({ company, base }: { company: Membership; base: string }) {
  const types = allowedTypes(company.kind);
  const [type, setType] = useState<ImportType>(types[0] ?? "buyer_order"), [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0), [uploaded, setUploaded] = useState("");
  const template = useImportRead<Template>(`/import-templates/${type}`);
  const command = useImportWrite(), inputId = useId(), hintId = useId(), typeId = useId();
  if (!canUpload(company)) return <Notice title="Upload access required">Buyer members and supplier owners of active businesses can upload CSV files. <WorkspaceLink href={base}>View import history</WorkspaceLink></Notice>;
  return <div className="p3-import-rail p3-import-stack">
    <div className="p3-import-actions"><WorkspaceLink href={base}>Import history</WorkspaceLink></div>
    <Panel title="Upload CSV" description="Upload first, validate next, then review before applying. Uploading does not change your cart or catalogue.">
      {command.uncertain && <UncertainNotice />}
      {uploaded ? <Notice tone="success" title="CSV uploaded"><WorkspaceLink className="button button-primary" href={`${base}/${uploaded}`}>Validate and review import</WorkspaceLink></Notice> : <ActionForm submit="Upload CSV" disabled={command.uncertain || command.busy} successMessage="CSV uploaded." onSave={async () => {
        if (!file) throw new Error("Choose a CSV file to upload.");
        const csv = await readCsvFile(file);
        const result = await command.write<{ id: string }>("/imports", { company_id: company.company_id, type, csv });
        setUploaded(result.id);
      }}>
        {types.length > 1 && <div className="app-field"><label htmlFor={typeId}>Import type</label><select id={typeId} value={type} disabled={command.uncertain} onChange={async event => {
          const next = event.target.value as ImportType;
          if (next === type || !types.includes(next)) return;
          if (file && !await requestConfirmation({ title: "Change import type?", description: "The selected file will be cleared. Choose a file matching the new template.", confirmLabel: "Change type", cancelLabel: "Keep file" })) return;
          setType(next); setFile(null); setFileKey(value => value + 1);
        }}>{types.map(value => <option key={value} value={value}>{importNames[value]}</option>)}</select></div>}
        {types.length === 1 && <p>{importNames[type]} CSV</p>}
        <div className="app-field"><label htmlFor={inputId}>CSV file</label><input key={fileKey} id={inputId} type="file" accept=".csv,text/csv" required disabled={command.uncertain} aria-describedby={hintId} onChange={event => setFile(event.target.files?.[0] ?? null)} /><span className="field-hint" id={hintId}>UTF-8 CSV, up to 128 KiB and 200 data rows. A header row is required.</span></div>
        {file && <p className="p3-import-filename">Selected: {file.name} ({file.size.toLocaleString("en-IN")} bytes)</p>}
      </ActionForm>}
    </Panel>
    <Panel title={`${importNames[type]} template`} description="Use these exact column names. JSON values must be CSV-quoted, with quotes escaped by doubling them.">
      <ReadStatus read={template} />
      {template.data && !template.loading && <div className="p3-import-stack">
        <div><h3>Required columns</h3><p className="p3-import-wrap">{template.data.headers.required.join(", ")}</p></div>
        {template.data.headers.allowed.some(column => !template.data!.headers.required.includes(column)) && <div><h3>Optional columns</h3><p className="p3-import-wrap">{template.data.headers.allowed.filter(column => !template.data!.headers.required.includes(column)).join(", ")}</p></div>}
        <p>{template.data.note}</p>
        {type === "buyer_order" && <p>Supply a product_id or sku. For an ambiguous SKU, include supplier_id. Configuration is a JSON object of option keys and values, or {"{}"} for no options. Matching configured quantities in your cart are replaced when applied. This does not place an order.</p>}
        {type === "catalogue" && <p>One row per SKU. Existing supplier SKUs update as drafts; new SKUs create drafts. For new products, the product JSON requires category_id, schema_id, name and tax_bps. Do not include supplier_id or sku in the JSON. <WorkspaceLink href={`/workspaces/${company.company_id}/products`}>Review your products</WorkspaceLink> for category, schema and product settings.</p>}
        {type === "catalogue" && <CatalogueReference />}
        {type === "price_tiers" && <p>Use existing supplier SKUs. Rows for each SKU replace its entire price schedule, not individual tiers. Include a threshold covering the minimum order quantity. Unit prices cannot increase at higher quantities.</p>}
        <div className="p3-import-actions"><button className="button button-secondary" type="button" onClick={() => {
          const url = URL.createObjectURL(new Blob([template.data!.template], { type: "text/csv;charset=utf-8" }));
          const link = document.createElement("a"); link.href = url; link.download = `pt-market-${type}-template.csv`; link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }}>Download CSV template</button></div>
      </div>}
    </Panel>
  </div>;
}

function CatalogueReference() {
  const categories = useImportRead<{ id: string; name: string }[]>("/categories");
  const [selected, setSelected] = useState("");
  const id = useId();
  return <details><summary>Find category and schema IDs for product JSON</summary><div className="p3-import-stack">
    <ReadStatus read={categories} />
    {categories.data && !categories.loading && <div className="app-field"><label htmlFor={id}>Reference category</label><select id={id} value={selected} onChange={event => setSelected(event.target.value)}><option value="">Choose a category</option>{categories.data.map(category => <option value={category.id} key={category.id}>{category.name}</option>)}</select></div>}
    {selected && <CategorySchemaReference key={selected} id={selected} />}
  </div></details>;
}
function CategorySchemaReference({ id }: { id: string }) {
  const category = useImportRead<{ id: string; schema: { id: string; version: number; definitions: Record<string, { label: string; required: boolean; values: string[] }> } | null }>(`/categories/${encodeURIComponent(id)}`);
  return <><ReadStatus read={category} />{category.data && !category.loading && (category.data.schema ? <>
    <dl className="p3-import-meta"><dt>category_id</dt><dd className="p3-import-id">{category.data.id}</dd><dt>schema_id</dt><dd className="p3-import-id">{category.data.schema.id}</dd><dt>Schema version</dt><dd>{category.data.schema.version}</dd></dl>
    <p>Use these IDs for new products in this category. Configure allowed_options from the current option definitions. Existing products can use partial product JSON; leave category/schema unchanged unless you intend to update them.</p>
    <pre aria-label="Current category option definitions">{JSON.stringify(category.data.schema.definitions, null, 2)}</pre>
  </> : <Notice>No configuration schema is available for this category. Choose another category or ask an administrator to configure it.</Notice>)}</>;
}

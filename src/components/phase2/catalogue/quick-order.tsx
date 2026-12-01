"use client";

import { useState } from "react";
import type { Page } from "../../workspace/api";
import { ActionForm, Notice, Panel, Table } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { Feedback, money, Pagination, ReadState, root, SelectField, useCommand, useRead } from "./shared";
import type { Category, Definitions, Line, Price, Supplier } from "./shared";
import { hasDuplicateLines, pageCount } from "./contracts";

type Preview = { valid: boolean; rows: { row: number; valid: boolean; line?: Line; price?: Price; available_quantity?: string | null; error?: { message: string } }[] };
export function QuickOrder({ company }: { company: string }) {
  const [text, setText] = useState(""), [supplier, setSupplier] = useState(""), [supplierPage, setSupplierPage] = useState(1), [category, setCategory] = useState("");
  const [configuration, setConfiguration] = useState<Record<string, string>>({}), [preview, setPreview] = useState<{ fingerprint: string; value: Preview } | null>(null), [selected, setSelected] = useState<number[]>([]), [applied, setApplied] = useState(false);
  const suppliers = useRead<Page<Supplier>>(`/suppliers?page=${supplierPage}&limit=30`), categories = useRead<Category[]>("/categories");
  const schema = useRead<{ schema: { definitions: Definitions } }>(category ? `/categories/${category}` : null), command = useCommand();
  const fingerprint = JSON.stringify([text, supplier, configuration]);
  const current = preview?.fingerprint === fingerprint ? preview.value : null;
  const chosen = (current?.rows ?? []).filter(row => row.valid && row.line && selected.includes(row.row)).map(row => row.line!);
  const duplicates = hasDuplicateLines(chosen);
  return <div className="p2-stack"><Panel title="Paste SKU quantities" description="One SKU and quantity per line, separated by a comma, space or tab. Up to 200 rows. Applying replaces matching configured quantities in your cart.">
    <ActionForm submit="Preview rows" onSave={async () => {
      const result = await command.run<Preview>("/cart/quick-order/preview", "POST", { buyer_id: company, text, ...(supplier ? { supplier_id: supplier } : {}), configuration }, undefined, "Rows checked. Select valid rows to apply.");
      if (!result) throw new Error("Preview could not be loaded.");
      setPreview({ fingerprint, value: result }); setSelected(result.rows.filter(row => row.valid).slice(0, 50).map(row => row.row)); setApplied(false);
    }}>
      <ReadState read={suppliers}><SelectField label="Supplier" value={supplier} onChange={setSupplier} empty="Any supplier" options={(suppliers.data?.items ?? []).map(item => ({ value: item.company_id, label: item.public_name }))} /><Pagination page={supplierPage} pages={pageCount(suppliers.data)} onChange={value => { setSupplierPage(value); setSupplier(""); }} /></ReadState>
      <label className="app-field"><span>SKU and quantity rows</span><textarea required rows={8} maxLength={50000} value={text} onChange={event => setText(event.target.value)} aria-describedby="quick-order-hint" /></label><p id="quick-order-hint">Use published SKUs. If a SKU belongs to multiple suppliers, choose its supplier.</p>
      <ReadState read={categories}><SelectField label="Category for shared options" empty="No shared options" value={category} onChange={value => { setCategory(value); setConfiguration({}); }} options={(categories.data ?? []).map(item => ({ value: item.id, label: item.name }))} /></ReadState>
      {category && <ReadState read={schema}><div className="p2-fields">{Object.entries(schema.data?.schema.definitions ?? {}).map(([key, definition]) => <SelectField key={key} label={definition.label} value={configuration[key] ?? ""} empty="Not selected" options={definition.values.map(value => ({ value, label: value }))} onChange={value => {
        const next = { ...configuration }; if (value) next[key] = value; else delete next[key]; setConfiguration(next);
      }} />)}</div><p>Shared options apply to every pasted row. Use individual product pages when rows need different options.</p></ReadState>}
    </ActionForm><Feedback command={command} /></Panel>
    {preview && !current && <Notice>Inputs changed. Preview rows again before applying.</Notice>}
    {current && <Panel title="Review rows" description="Only selected valid rows are applied. Prices and product rules are revalidated when you apply.">
      {!current.rows.length && <Notice>No non-empty rows found. Add SKU and quantity lines above.</Notice>}
      <Table caption="Quick order preview" headers={["Select", "Row", "Product", "Quantity", "Current total", "Result"]}>{current.rows.map(row => <tr key={row.row}><td><label className="p2-check-target"><input type="checkbox" aria-label={`Select row ${row.row}`} disabled={!row.valid || applied || command.busy} checked={selected.includes(row.row)} onChange={event => setSelected(values => event.target.checked ? [...values, row.row] : values.filter(value => value !== row.row))} /></label></td><td>{row.row}</td><td>{row.price?.name ?? "Not available"}</td><td>{row.line?.quantity ?? "Not available"}</td><td>{row.price ? money(row.price.total) : "Not available"}</td><td>{row.valid ? "Ready" : row.error?.message ?? "Requested quantity unavailable"}</td></tr>)}</Table>
      {duplicates && <Notice tone="error">The selection contains duplicate product configurations. Combine their quantities in the pasted text, then preview again.</Notice>}
      {chosen.length > 50 && <Notice tone="error">Select at most 50 rows per apply.</Notice>}
      <button className="button button-primary" disabled={!chosen.length || chosen.length > 50 || duplicates || command.busy || applied} onClick={() => command.run("/cart/quick-order/apply", "POST", { buyer_id: company, items: chosen }, () => setApplied(true), "Selected quantities applied to cart.")}>{applied ? "Applied to cart" : `Apply ${chosen.length} selected rows`}</button><WorkspaceLink href={`${root(company)}/cart`}>Review cart</WorkspaceLink>
    </Panel>}
  </div>;
}

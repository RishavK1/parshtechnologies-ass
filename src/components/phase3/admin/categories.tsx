"use client";

import { useId, useState } from "react";
import { api } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Confirmation, Empty, Field, Panel, Status, Table } from "../../workspace/ui";
import { definitionsFromDraft, draftFromDefinitions, rulesFromForm } from "./model";
import type { AttributeDraft, Category, CategoryDetail, Rules } from "./model";
import { Back, Heading, PagedResults, ReadState, usePaged, useRead } from "./shared";

function Lines({ label, name, value = "", hint, maxLength = 10000 }: { label: string; name: string; value?: string; hint?: string; maxLength?: number }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><textarea id={id} name={name} defaultValue={value} rows={4} maxLength={maxLength} aria-describedby={hint ? `${id}-hint` : undefined} />{hint && <span className="field-hint" id={`${id}-hint`}>{hint}</span>}</div>;
}
function RulesFields({ rules }: { rules?: Rules }) {
  return <div className="p3a-stack"><div className="p3a-fields">
    <Field label="Minimum order quantity" name="moq" defaultValue={rules?.moq ?? "1"} required inputMode="decimal" maxLength={15} />
    <Field label="Pack size" name="pack_size" defaultValue={rules?.pack_size ?? "1"} required inputMode="decimal" maxLength={15} />
    <Field label="Lead time (days)" name="lead_time_days" type="number" required min={0} max={3650} step={1} defaultValue={rules?.lead_time_days ?? 0} />
  </div><Lines label="Required compliance document types" name="required_compliance" value={rules?.required_compliance.join("\n")} hint="One document type per line, for example food_safety_certificate or material_test_report. Leave blank if none are required. Suppliers must attach matching, ready documents." /></div>;
}
function Attributes({ rows, setRows }: { rows: AttributeDraft[]; setRows: (rows: AttributeDraft[]) => void }) {
  const id = useId();
  const update = (index: number, patch: Partial<AttributeDraft>) => setRows(rows.map((row, i) => i === index ? { ...row, ...patch } : row));
  return <div className="p3a-stack"><p className="field-hint">Each attribute is a choice from fixed options. Text, numeric and file attributes are not supported. Existing schema versions remain immutable.</p>
    {!rows.length && <p>No configurable attributes. Add an attribute if products need selectable options.</p>}
    {rows.map((row, index) => <fieldset key={index} className="p3a-attribute"><legend>Attribute {index + 1}</legend>
      <div className="p3a-fields"><Field label="Attribute key" value={row.key} maxLength={40} required onChange={event => update(index, { key: event.target.value })} hint="Lowercase letters, numbers and underscores. Start with a letter." />
        <Field label="Display label" value={row.label} required maxLength={160} onChange={event => update(index, { label: event.target.value })} /></div>
      <div className="app-field"><label htmlFor={`${id}-${index}-values`}>Options, one per line</label><textarea id={`${id}-${index}-values`} value={row.values} required rows={4} maxLength={12100} onChange={event => update(index, { values: event.target.value })} /></div>
      <div className="p3a-actions"><label className="p3a-check"><input type="checkbox" checked={row.required} onChange={event => update(index, { required: event.target.checked })} />Required when configuring a product</label><button className="button button-secondary" type="button" onClick={() => setRows(rows.filter((_, i) => i !== index))}>Remove attribute {index + 1}</button></div>
    </fieldset>)}
    <div><button className="button button-secondary" type="button" disabled={rows.length >= 30} onClick={() => setRows([...rows, { key: "", label: "", required: true, values: "" }])}>Add attribute</button></div>
  </div>;
}
function Basics({ category }: { category?: Category }) {
  return <div className="p3a-fields"><Field label="Category name" name="name" required maxLength={160} defaultValue={category?.name} /><Field label="URL slug" name="slug" required maxLength={100} pattern="[a-z0-9]+(-[a-z0-9]+)*" defaultValue={category?.slug} hint="Lowercase words separated by hyphens." /></div>;
}
function basicData(data: FormData) {
  const name = String(data.get("name") ?? "").trim(), slug = String(data.get("slug") ?? "").trim();
  if (!name || name.length > 160 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 100) throw new Error("Enter a category name and a lowercase, hyphen-separated slug.");
  return { name, slug };
}
function NewCategory() {
  const [rows, setRows] = useState<AttributeDraft[]>([]);
  const [created, setCreated] = useState<Category>();
  return <><Heading title="New category" description="Create a category with its first schema version and ordering rules." action={<Back section="categories">All categories</Back>} />
    <div className="p3a-rail"><Panel title="Category setup">{created ? <div className="p3a-stack"><p>Category created.</p><WorkspaceLink className="button button-secondary" href={`/workspaces/admin/categories/${created.id}`}>Manage {created.name}</WorkspaceLink></div> : <ActionForm submit="Create category" changeKey={JSON.stringify(rows)} onSave={async data => {
      const result = await api<Category>("/admin/categories", { method: "POST", body: { ...basicData(data), definitions: definitionsFromDraft(rows), rules: rulesFromForm(data) } });
      setCreated(result);
    }}><Basics /><h3>Configurable attributes</h3><Attributes rows={rows} setRows={setRows} /><h3>Ordering and compliance rules</h3><RulesFields /></ActionForm>}</Panel></div>
  </>;
}
function SchemaEditor({ category, reload }: { category: CategoryDetail; reload: () => void }) {
  const [rows, setRows] = useState(() => draftFromDefinitions(category.schema.definitions));
  const [pending, setPending] = useState<ReturnType<typeof definitionsFromDraft> | null>(null);
  return <><Panel title={`Attribute schema, version ${category.schema.version}`} description="Saving creates a new version. Existing products retain their saved schema until updated.">
    <ActionForm submit="Review new version" successMessage="Review the new schema version before creating it." changeKey={JSON.stringify(rows)} onSave={async () => setPending(definitionsFromDraft(rows))}><Attributes rows={rows} setRows={setRows} /></ActionForm>
  </Panel><Panel title="Schema history"><Table caption="Immutable category schema versions" headers={["Version", "Attributes", "Options"]}>{category.schemas.map(schema => <tr key={schema.id}><td>{schema.version}{schema.id === category.schema.id ? " (latest)" : ""}</td><td>{Object.entries(schema.definitions).map(([key, value]) => `${value.label} (${key}${value.required ? ", required" : ""})`).join("; ") || "None"}</td><td>{Object.values(schema.definitions).map(value => `${value.label}: ${value.values.join(", ")}`).join("; ") || "None"}</td></tr>)}</Table></Panel>
    <Confirmation open={pending !== null} onCancel={() => setPending(null)} title="Create a new schema version?" label="Create version" onConfirm={async () => { await api(`/admin/categories/${category.id}/schemas`, { method: "POST", body: { definitions: pending } }); reload(); }}>
      <p>This creates version {category.schema.version + 1} with {pending ? Object.keys(pending).length : 0} attributes. Previous versions cannot be changed.</p>
    </Confirmation></>;
}
function CategoryEditor({ id, tab }: { id: string; tab: string }) {
  const read = useRead<CategoryDetail>(`/admin/categories/${encodeURIComponent(id)}`);
  const [archive, setArchive] = useState(false);
  if (!["details", "schemas", "rules"].includes(tab)) return <Empty title="Category view not found" action={<Back section="categories">All categories</Back>} />;
  const category = read.data;
  return <><Heading title={category?.name ?? "Category"} description="Manage category availability, immutable attributes and product requirements." action={<Back section="categories">All categories</Back>} />
    <ReadState loading={read.loading} error={read.error} retry={read.reload}>{!read.loading && !read.error && category && <div className="p3a-rail">
      <nav className="p3a-tabs" aria-label="Category sections">{[["details", "Details"], ["schemas", "Attribute schemas"], ["rules", "Ordering rules"]].map(([key, label]) => <WorkspaceLink className="button button-secondary" key={key} href={`/workspaces/admin/categories/${id}${key === "details" ? "" : `/${key}`}`} aria-current={tab === key ? "page" : undefined}>{label}</WorkspaceLink>)}</nav>
      {tab === "details" && <Panel title="Category details" action={<Status value={category.active ? "active" : "archived"} />}><ActionForm key={`${category.name}-${category.slug}`} onSuccess={read.reload} onSave={async data => { await api(`/admin/categories/${id}`, { method: "PATCH", body: basicData(data) }); }}><Basics category={category} /></ActionForm>
        <div className="form-actions"><button className="button button-secondary" type="button" onClick={() => setArchive(true)}>{category.active ? "Archive category" : "Reactivate category"}</button></div>
      </Panel>}
      {tab === "schemas" && <SchemaEditor key={category.schema.id} category={category} reload={read.reload} />}
      {tab === "rules" && <Panel title="Ordering and compliance rules" description="Published products must remain valid. Update or archive affected products before applying stricter requirements."><ActionForm key={JSON.stringify(category.rules)} onSuccess={read.reload} submit="Save rules" onSave={async data => { await api(`/admin/categories/${id}/rules`, { method: "PUT", body: rulesFromForm(data) }); }}><RulesFields rules={category.rules} /></ActionForm></Panel>}
      <Confirmation open={archive} title={category.active ? "Archive this category?" : "Reactivate this category?"} label={category.active ? "Archive category" : "Reactivate category"} onCancel={() => setArchive(false)} onConfirm={async () => { await api(`/admin/categories/${id}`, { method: "PATCH", body: { active: !category.active } }); read.reload(); }}><p>{category.active ? "This category will no longer appear in active category discovery. Existing product and order records are not deleted." : "This category will appear in active category discovery again."}</p></Confirmation>
    </div>}</ReadState></>;
}
function CategoryList() {
  const read = usePaged<Category>("/admin/categories");
  return <><Heading title="Categories" description="Manage every category with equal visibility, including archived categories." action={<WorkspaceLink href="/workspaces/admin/categories/new" className="button button-primary">New category</WorkspaceLink>} /><Panel title="Category directory"><PagedResults read={read} empty="No categories yet">{items => <Table caption="Categories" headers={["Category", "URL slug", "Availability", "Action"]}>{items.map(item => <tr key={item.id}><td>{item.name}</td><td>{item.slug}</td><td><Status value={item.active ? "active" : "archived"} /></td><td><WorkspaceLink className="button button-secondary" href={`/workspaces/admin/categories/${item.id}`}>Manage<span className="sr-only"> {item.name}</span></WorkspaceLink></td></tr>)}</Table>}</PagedResults></Panel></>;
}
export function Categories({ segments }: { segments: string[] }) {
  if (!segments.length) return <CategoryList />;
  if (segments.length === 1 && segments[0] === "new") return <NewCategory />;
  if (segments.length > 2) return <Empty title="Category view not found" />;
  return <CategoryEditor id={segments[0]} tab={segments[1] ?? "details"} />;
}

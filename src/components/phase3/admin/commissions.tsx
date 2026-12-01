"use client";

import { useId, useState } from "react";
import { api } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Confirmation, Empty, Field, Panel, Table } from "../../workspace/ui";
import { closePeriod, commissionFromForm, commissionPeriod } from "./model";
import type { Category, Commission } from "./model";
import { Back, Heading, PagedResults, ReadState, timestamp, usePaged, useRead } from "./shared";

function ScopeField({ value, setValue }: { value: string; setValue: (value: string) => void }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>Rule scope</label><select name="scope" id={id} value={value} onChange={event => setValue(event.target.value)}><option value="global">Global default</option><option value="category">Category override</option><option value="supplier">Supplier override</option></select></div>;
}
function NewCommission() {
  const [scope, setScope] = useState("global"), [created, setCreated] = useState(false);
  const categoryId = useId();
  const categories = useRead<Category[]>(scope === "category" ? "/categories" : null);
  return <><Heading title="New commission rule" description="Set an effective-dated rate. Existing earned commissions remain unchanged." action={<Back section="commissions">All commission rules</Back>} /><div className="p3a-rail"><Panel title="Commission schedule">
    {created ? <div className="p3a-stack"><p>Commission rule created.</p><Back section="commissions">View commission rules</Back></div> : <ActionForm submit="Create rule" changeKey={scope} disabled={scope === "category" && (!categories.data?.length || categories.loading || !!categories.error)} onSave={async data => { await api("/admin/commission-rules", { method: "POST", body: commissionFromForm(data) }); setCreated(true); }}>
      <ScopeField value={scope} setValue={setScope} />
      {scope === "category" && <ReadState loading={categories.loading} error={categories.error} retry={categories.reload}>{categories.data && <div className="app-field"><label htmlFor={categoryId}>Category</label><select id={categoryId} name="target_id" required defaultValue=""><option value="" disabled>Choose a category</option>{categories.data.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}</select>{!categories.data.length && <p>No active categories are available.</p>}</div>}</ReadState>}
      {scope === "supplier" && <Field label="Supplier business ID" name="target_id" required maxLength={36} hint="Copy the supplier ID from the business directory. The server verifies it belongs to a supplier." />}
      <div className="p3a-fields"><Field label="Commission rate (%)" name="rate" required inputMode="decimal" maxLength={6} hint="0 to 100%, up to two decimal places." /><Field label="Starts at" name="starts_at" type="datetime-local" required /><Field label="Ends at (optional)" name="ends_at" type="datetime-local" hint="Leave blank for an open-ended rule." /></div>
      <p className="field-hint">Dates use your local time zone. The start is inclusive and the end is exclusive. Rules for the same scope cannot overlap. A supplier rule overrides category and global rules; a category rule overrides the global default.</p>
    </ActionForm>}
  </Panel></div></>;
}
function CloseRule({ rule, reload }: { rule: Commission; reload: () => void }) {
  const [editing, setEditing] = useState(false), [end, setEnd] = useState<string | null>(null);
  if (commissionPeriod(rule) === "ended") return <span>Historical</span>;
  return <><button className="button button-secondary" type="button" onClick={() => setEditing(!editing)} aria-expanded={editing}>{editing ? "Hide end form" : rule.ends_at ? "Shorten period" : "Set end"}</button>
    {editing && <ActionForm submit="Review end" successMessage="Review the proposed end before confirming." onSave={async data => { setEnd(closePeriod(rule, String(data.get("ends_at") ?? "")).ends_at); }}><Field label="New end (local time)" name="ends_at" type="datetime-local" required /><p className="field-hint">The end cannot precede now, follow an existing end or be at/before the start.</p></ActionForm>}
    <Confirmation open={end !== null} title="Close this commission period?" label="Confirm end" onCancel={() => setEnd(null)} onConfirm={async () => { if (!end) return; closePeriod(rule, end); await api(`/admin/commission-rules/${rule.id}`, { method: "PATCH", body: { ends_at: end } }); setEditing(false); reload(); }}><p>The rule will stop applying at {end ? timestamp(end) : ""}. The rate and historical earnings will not change. A replacement rate requires a new rule.</p></Confirmation>
  </>;
}
export function Commissions({ segments }: { segments: string[] }) {
  if (segments.length === 1 && segments[0] === "new") return <NewCommission />;
  if (segments.length) return <Empty title="Commission view not found" action={<Back section="commissions">All commission rules</Back>} />;
  return <CommissionList />;
}
function CommissionList() {
  const read = usePaged<Commission>("/admin/commission-rules");
  return <><Heading title="Commission rules" description="Effective supplier rules override category rules, which override the global default. Periods include the start but exclude the end." action={<WorkspaceLink className="button button-primary" href="/workspaces/admin/commissions/new">New rule</WorkspaceLink>} /><Panel title="Commission schedules" description="Rates are saved on accepted commerce terms. These changes do not recalculate historical earned commission."><PagedResults read={read} empty="No commission rules">{items => <Table caption="Commission schedules" headers={["Scope", "Rate", "Start (inclusive)", "End (exclusive)", "Period", "Action"]}>{items.map(item => <tr key={item.id}><td>{item.supplier_id ? <><span>Supplier</span><br /><WorkspaceLink href={`/workspaces/admin/businesses/${item.supplier_id}`}>{item.supplier_id}</WorkspaceLink></> : item.category_id ? <><span>Category</span><br /><WorkspaceLink href={`/workspaces/admin/categories/${item.category_id}`}>{item.category_id}</WorkspaceLink></> : "Global default"}</td><td>{(item.rate_bps / 100).toFixed(2)}%</td><td>{timestamp(item.starts_at)}</td><td>{timestamp(item.ends_at)}</td><td>{commissionPeriod(item)}</td><td><CloseRule rule={item} reload={read.reload} /></td></tr>)}</Table>}</PagedResults></Panel></>;
}

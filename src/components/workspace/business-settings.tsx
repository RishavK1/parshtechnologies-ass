"use client";
import { useEffect, useState } from "react";
import { api, message } from "./api";
import type { Address, Approver, Company, Member, Membership, Page } from "./api";
import { ActionForm, Confirmation, Empty, Field, Loading, Notice, Panel, ReadFailure, Status, Table } from "./ui";

export function BusinessSettings({ page, company, reload }: { page: string; company: Membership; reload: () => Promise<void> }) {
  const owner = company.role === "owner", base = `/companies/${company.company_id}`;
  if (page === "business") return <CompanyForm base={base} owner={owner} reload={reload} />;
  if (page === "addresses") return <Addresses base={base} owner={owner} />;
  return <Team base={base} owner={owner} reload={reload} />;
}
function CompanyForm({ base, owner, reload }: { base: string; owner: boolean; reload: () => Promise<void> }) {
  const [data, setData] = useState<Company | null>(null), [error, setError] = useState("");
  useEffect(() => { api<Company>(base).then(setData).catch(err => setError(message(err))); }, [base]);
  if (error) return <><Notice tone="error">{error}</Notice><ReadFailure /></>;
  if (!data) return <Loading />;
  return <Panel title="Registered business" description="Use the legal details that appear on your business documents.">
    {!owner && <Notice>Only a business owner can change these details.</Notice>}
    <ActionForm disabled={!owner} onSave={async form => { await api(base, { method: "PATCH", body: { name: form.get("name"), tax_id: form.get("tax_id") || null, tax_display: form.get("tax_display") } }); await reload(); }}>
      <fieldset disabled={!owner}><Field label="Legal business name" name="name" defaultValue={data.name} required maxLength={160} />
        <Field label="Business type" value={data.kind} readOnly hint="Business type is fixed at registration." />
        <Field label="Tax registration number" name="tax_id" defaultValue={data.tax_id ?? ""} maxLength={40} />
        <div className="app-field"><label htmlFor="price-display">Price display preference</label><select name="tax_display" id="price-display" defaultValue={data.tax_display}><option value="exclusive">Excluding tax</option><option value="inclusive">Including tax</option></select></div>
      </fieldset>
    </ActionForm>
  </Panel>;
}
export function Pagination({ data, onPage }: { data: { page: number; limit: number; total: number }; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(data.total / data.limit));
  return <div className="table-pagination"><span>{data.total} {data.total === 1 ? "record" : "records"}<span className="pagination-page">Page {data.page} of {pages}</span></span><div><button type="button" className="button button-secondary" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Previous</button><button type="button" className="button button-secondary" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>Next</button></div></div>;
}
function Addresses({ base, owner }: { base: string; owner: boolean }) {
  const [data, setData] = useState<Page<Address> | null>(null), [page, setPage] = useState(1), [error, setError] = useState("");
  const [edit, setEdit] = useState<Address | "new" | null>(null), [remove, setRemove] = useState<Address | null>(null);
  async function load() { setData(await api<Page<Address>>(`${base}/addresses?page=${page}&limit=10`)); }
  useEffect(() => { load().catch(err => setError(message(err))); }, [base, page]);
  if (error && !data) return <><Notice tone="error">{error}</Notice><ReadFailure /></>;
  return <div className="settings-stack">{error && <Notice tone="error">{error}</Notice>}
    <Panel title="Saved addresses" description="Addresses used for billing and delivery." action={owner && <button className="button button-primary" type="button" onClick={() => setEdit("new")}>Add address</button>}>
      {!data ? <Loading /> : data.items.length ? <><Table caption="Business addresses" headers={["Label", "Address", "Postal code", "Actions"]}>{data.items.map(address => <tr key={address.id}><td><strong>{address.label}</strong></td><td><div className="table-lines"><span>{address.line1}</span><small>{address.city}, {address.region}, {address.country}</small></div></td><td>{address.postal_code}</td><td>{owner ? <div className="table-actions"><button className="text-button" type="button" onClick={() => setEdit(address)} aria-label={`Edit ${address.label}`}>Edit</button><button className="text-button" type="button" onClick={() => setRemove(address)} aria-label={`Archive ${address.label}`}>Archive</button></div> : "Owner managed"}</td></tr>)}</Table><Pagination data={data} onPage={setPage} /></> : <Empty title="No saved addresses yet.">A business owner can add billing and delivery addresses here.</Empty>}
    </Panel>
    {edit && <Panel title={edit === "new" ? "Add an address" : `Edit ${edit.label}`} action={<button className="text-button" type="button" onClick={() => setEdit(null)}>Cancel</button>}>
      <ActionForm key={edit === "new" ? "new" : edit.id} submit={edit === "new" ? "Add address" : "Save address"} onSave={async form => {
        const body = Object.fromEntries(["label", "line1", "city", "region", "postal_code", "country"].map(key => [key, form.get(key)]));
        await api(`${base}/addresses${edit === "new" ? "" : "/" + edit.id}`, { method: edit === "new" ? "POST" : "PATCH", body }); await load(); setEdit(null);
      }}><Field label="Address label" name="label" defaultValue={edit === "new" ? "" : edit.label} required maxLength={160} placeholder="e.g. Head office" /><Field label="Street address" name="line1" defaultValue={edit === "new" ? "" : edit.line1} autoComplete="street-address" required maxLength={300} />
        <div className="form-columns"><Field label="City" name="city" defaultValue={edit === "new" ? "" : edit.city} autoComplete="address-level2" required maxLength={160} /><Field label="State / region" name="region" defaultValue={edit === "new" ? "" : edit.region} autoComplete="address-level1" required maxLength={160} /></div>
        <div className="form-columns"><Field label="Postal code" name="postal_code" defaultValue={edit === "new" ? "" : edit.postal_code} autoComplete="postal-code" pattern="[A-Za-z0-9 -]{3,16}" required /><Field label="Country code" name="country" defaultValue={edit === "new" ? "IN" : edit.country} pattern="[A-Z]{2}" required maxLength={2} hint="Two uppercase letters, e.g. IN." /></div>
      </ActionForm>
    </Panel>}
    <Confirmation open={!!remove} title="Archive this address?" label="Archive address" onCancel={() => setRemove(null)} onConfirm={async () => { await api(`${base}/addresses/${remove!.id}`, { method: "DELETE" }); await load(); }}><p>{remove?.label} will no longer be available for new purchases. Existing order records remain unchanged.</p></Confirmation>
  </div>;
}
function Team({ base, owner, reload }: { base: string; owner: boolean; reload: () => Promise<void> }) {
  const [data, setData] = useState<Page<Member> | null>(null), [approvers, setApprovers] = useState<Approver[]>([]), [page, setPage] = useState(1), [error, setError] = useState("");
  const [action, setAction] = useState<{ member: Member; type: "remove" | "role" | "approver"; role?: string } | null>(null), [adding, setAdding] = useState(false);
  async function load() {
    const [members, assignments] = await Promise.all([api<Page<Member>>(`${base}/members?page=${page}&limit=10`), api<Page<Approver>>(`${base}/approvers?limit=100`)]);
    const all = [...assignments.items];
    for (let next = 2; all.length < assignments.total; next++) {
      const extra = await api<Page<Approver>>(`${base}/approvers?page=${next}&limit=100`);
      if (!extra.items.length) break;
      all.push(...extra.items);
    }
    setData(members); setApprovers(all);
  }
  useEffect(() => { load().catch(err => setError(message(err))); }, [base, page]);
  if (error && !data) return <><Notice tone="error">{error}</Notice><ReadFailure /></>;
  return <div className="settings-stack">{error && <Notice tone="error">{error}</Notice>}
    <Panel title="People in your business" description="Owners manage business settings. Members can access permitted buying workflows." action={owner && <button className="button button-primary" type="button" onClick={() => setAdding(!adding)}>{adding ? "Cancel" : "Add team member"}</button>}>
      {!data ? <Loading /> : data.items.length ? <><Table caption="Team members and roles" headers={["Member", "Role", "Approver", "Actions"]}>{data.items.map(member => {
        const assignment = approvers.find(item => item.member_id === member.id);
        return <tr key={member.id}><td><div className="table-lines"><strong>{member.display_name}</strong><small className="reference-id">{member.user_id}</small></div></td><td><Status value={member.role} /></td><td>{assignment ? "Designated approver" : "Not assigned"}</td><td>{owner ? <div className="table-actions"><button className="text-button" type="button" onClick={() => setAction({ member, type: "role", role: member.role === "owner" ? "member" : "owner" })}>{member.role === "owner" ? "Make member" : "Make owner"}</button><button className="text-button" type="button" onClick={() => setAction({ member, type: "approver" })}>{assignment ? "Remove approver" : "Make approver"}</button><button className="text-button" type="button" onClick={() => setAction({ member, type: "remove" })}>Remove</button></div> : "Owner managed"}</td></tr>;
      })}</Table><Pagination data={data} onPage={setPage} /></> : <Empty title="No members found.">Refresh the workspace to check your access.</Empty>}
    </Panel>
    {adding && owner && <Panel title="Add an existing account" description="Ask your teammate for the account ID on their account settings page. This does not send an email invitation.">
      <ActionForm submit="Add member" onSave={async (form, element) => { await api(`${base}/members`, { method: "POST", body: { user_id: form.get("user_id"), role: form.get("role") } }); element.reset(); await load(); }}>
        <Field label="Account ID" name="user_id" required pattern="[a-fA-F0-9-]{36}" maxLength={36} spellCheck={false} />
        <div className="app-field"><label htmlFor="member-role">Business role</label><select id="member-role" name="role"><option value="member">Member</option><option value="owner">Owner</option></select><span className="field-hint">Owners can manage business details, files and team access.</span></div>
      </ActionForm>
    </Panel>}
    <Notice title="Approvers are designated contacts.">An approver assignment records responsibility. It does not create an automated multi-stage approval process.</Notice>
    <Confirmation open={!!action} title={action?.type === "remove" ? "Remove team member?" : action?.type === "role" ? `Change role to ${action.role}?` : "Change approver assignment?"} label={action?.type === "remove" ? "Remove member" : "Confirm change"} onCancel={() => setAction(null)} onConfirm={async () => {
      if (!action) return;
      if (action.type === "remove") await api(`${base}/members/${action.member.id}`, { method: "DELETE" });
      else if (action.type === "role") await api(`${base}/members/${action.member.id}`, { method: "PATCH", body: { role: action.role } });
      else {
        const assignment = approvers.find(item => item.member_id === action.member.id);
        await api(`${base}/approvers${assignment ? "/" + assignment.id : ""}`, { method: assignment ? "DELETE" : "POST", ...(assignment ? {} : { body: { member_id: action.member.id } }) });
      }
      await load(); await reload();
    }}><p>This changes {action?.member.display_name}’s access or responsibilities. At least one owner must remain in the business.</p></Confirmation>
  </div>;
}

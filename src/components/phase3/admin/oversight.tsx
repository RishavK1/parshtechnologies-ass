"use client";

import { useEffect, useState } from "react";
import { api, date } from "../../workspace/api";
import type { Page, Profile } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { Confirmation, Empty, Panel, Status, Table } from "../../workspace/ui";
import type { AdminUser, AuditEvent, Business } from "./model";
import { eventLink } from "./model";
import { Back, Heading, PagedResults, ReadState, timestamp, usePaged } from "./shared";

function StatusChange({ record, kind, own = false, reload }: { record: { id: string; status: string }; kind: "users" | "companies"; own?: boolean; reload: () => void }) {
  const [open, setOpen] = useState(false);
  const next = record.status === "suspended" ? "active" : "suspended", verb = next === "active" ? "Reactivate" : "Suspend";
  return <><button type="button" className="button button-secondary" disabled={own} onClick={() => setOpen(true)}>{own ? "Your administrator account" : verb}</button><Confirmation open={open} title={`${verb} this ${kind === "users" ? "user" : "business"}?`} label={verb} onCancel={() => setOpen(false)} onConfirm={async () => { await api(`/admin/${kind}/${record.id}/status`, { method: "PATCH", body: { status: next } }); reload(); }}><p>{next === "suspended" ? "Access will be restricted. Existing records are retained. This does not delete data or change verification decisions." : "Access will be restored subject to existing roles and verification requirements."}</p></Confirmation></>;
}
export function Users({ profile }: { profile: Profile }) {
  const read = usePaged<AdminUser>("/admin/users");
  return <><Heading title="Users" description="Review account status. Administrators cannot change their own status here." /><Panel title="User directory"><PagedResults read={read} empty="No users found">{items => <Table caption="User accounts" headers={["Display name", "User ID", "Status", "Created", "Action"]}>{items.map(item => <tr key={item.id}><td>{item.display_name}</td><td>{item.id}</td><td><Status value={item.status} /></td><td>{date(item.created_at)}</td><td><StatusChange record={item} kind="users" own={item.id === profile.id} reload={read.reload} /></td></tr>)}</Table>}</PagedResults></Panel></>;
}
// Business oversight has no separate admin detail route. Resolve the authorized
// paginated directory instead of calling the membership-only /companies/:id.
function useBusiness(id: string) {
  const [record, setRecord] = useState<Business>(), [loading, setLoading] = useState(true), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setRecord(undefined);
    void (async () => {
      try {
        for (let page = 1; page <= 10000; page++) {
          const result = await api<Page<Business>>(`/admin/companies?page=${page}&limit=100`, { signal: controller.signal });
          if (controller.signal.aborted) return;
          const found = result.items.find(item => item.id === id);
          if (found) { setRecord(found); return; }
          if (page * result.limit >= result.total || !result.items.length) break;
        }
        throw new Error("This business was not found in the authorized directory.");
      } catch (error) { if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "This business could not be loaded."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [id, revision]);
  return { record: record?.id === id ? record : undefined, loading, error, reload: () => setRevision(value => value + 1) };
}
function BusinessDetail({ id }: { id: string }) {
  const read = useBusiness(id);
  return <><Heading title={read.record?.name ?? "Business"} description="Status and verification are separate. Reactivation does not grant approval." action={<Back section="businesses">All businesses</Back>} /><ReadState loading={read.loading} error={read.error} retry={read.reload}>{!read.loading && !read.error && read.record && <div className="p3a-rail"><Panel title="Business record" action={<StatusChange record={read.record} kind="companies" reload={read.reload} />}><dl className="p3a-fields">
    <div><dt>Business ID</dt><dd>{read.record.id}</dd></div><div><dt>Kind</dt><dd>{read.record.kind}</dd></div><div><dt>Tax ID</dt><dd>{read.record.tax_id ?? "Not provided"}</dd></div><div><dt>Created</dt><dd>{date(read.record.created_at)}</dd></div><div><dt>Status</dt><dd><Status value={read.record.status} /></dd></div><div><dt>Verification</dt><dd><Status value={read.record.verification_status} /></dd></div>
    </dl></Panel><Panel title="Related work" description="Open the verification and order queues to find records for this business."><div className="p3a-actions"><WorkspaceLink className="button button-secondary" href="/workspaces/admin/verifications">Verification queue</WorkspaceLink><WorkspaceLink className="button button-secondary" href="/workspaces/admin/orders">Orders</WorkspaceLink></div></Panel></div>}</ReadState></>;
}
function BusinessList() {
  const read = usePaged<Business>("/admin/companies");
  return <><Heading title="Businesses" description="Review business status and verification without changing account roles." /><Panel title="Business directory"><PagedResults read={read} empty="No businesses found">{items => <Table caption="Businesses" headers={["Business", "Kind", "Tax ID", "Status", "Verification", "Actions"]}>{items.map(item => <tr key={item.id}><td><WorkspaceLink href={`/workspaces/admin/businesses/${item.id}`}>{item.name}</WorkspaceLink></td><td>{item.kind}</td><td>{item.tax_id ?? "Not provided"}</td><td><Status value={item.status} /></td><td><Status value={item.verification_status} /></td><td><div className="p3a-actions"><WorkspaceLink className="button button-secondary" href={`/workspaces/admin/businesses/${item.id}`}>Details</WorkspaceLink><StatusChange record={item} kind="companies" reload={read.reload} /></div></td></tr>)}</Table>}</PagedResults></Panel></>;
}
export function Businesses({ segments }: { segments: string[] }) {
  if (!segments.length) return <BusinessList />;
  if (segments.length !== 1) return <Empty title="Business view not found" />;
  return <BusinessDetail id={segments[0]} />;
}
export function Audit() {
  const read = usePaged<AuditEvent>("/admin/audit-events");
  return <><Heading title="Audit log" description="Immutable administrative events, newest first. History cannot be edited or cleared." /><Panel title="Recorded events"><PagedResults read={read} empty="No audit events recorded">{items => <Table caption="Audit events" headers={["Time", "Actor", "Action", "Entity", "Details"]}>{items.map(item => {
    const link = eventLink(item);
    return <tr key={item.id}><td>{timestamp(item.created_at)}</td><td>{item.actor_id ?? "System"}</td><td>{item.action}</td><td>{link ? <WorkspaceLink href={link}>{item.entity_id}</WorkspaceLink> : item.entity_id}</td><td>{Object.keys(item.details).length ? <details><summary>View recorded details</summary><pre>{JSON.stringify(item.details, null, 2)}</pre></details> : "None"}</td></tr>;
  })}</Table>}</PagedResults></Panel></>;
}

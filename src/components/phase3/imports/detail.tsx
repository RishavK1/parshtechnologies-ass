"use client";

import { useEffect, useId, useState } from "react";
import { date, message } from "../../workspace/api";
import type { Membership, Page, Profile } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { Confirmation, Empty, Notice, Panel, Status, Table } from "../../workspace/ui";
import { applyBody, canChange, canUpload, importNames, pageCount, summaryText } from "./model";
import type { AppliedResult, ImportJob, ImportRow } from "./model";
import { ImportPagination, ReadStatus, UncertainNotice, useImportRead, useImportWrite } from "./shared";

export function ImportDetail({ id, company, profile, base }: { id: string; company: Membership; profile: Profile; base: string }) {
  const scope = `company_id=${encodeURIComponent(company.company_id)}`;
  const path = `/imports/${encodeURIComponent(id)}`;
  const read = useImportRead<ImportJob>(`${path}?${scope}`);
  const [page, setPage] = useState(1);
  const [reviewedHash, setReviewedHash] = useState(""), [modal, setModal] = useState<"apply" | "cancel" | null>(null);
  const [error, setError] = useState(""), [success, setSuccess] = useState("");
  const [changed, setChanged] = useState(false), command = useImportWrite(), reviewId = useId();
  const rows = useImportRead<Page<ImportRow>>(`${path}/rows?${scope}&page=${page}&limit=20`);
  const job = read.data;
  const correctScope = job?.company_id === company.company_id;
  const mutable = !!job && correctScope && canChange(job, company, profile.id);
  const closed = job && ["applied", "cancelled"].includes(job.state);
  const reviewed = !!job?.validation_hash && reviewedHash === job.validation_hash;
  let ready = false;
  if (job) { try { applyBody(job); ready = true; } catch { /* Only a complete valid summary enables apply. */ } }
  useEffect(() => { if (rows.data && page > pageCount(rows.data)) setPage(pageCount(rows.data)); }, [rows.data, page]);
  function refresh() {
    setReviewedHash(""); read.reload(); rows.reload();
  }
  async function mutate(action: "validate" | "apply" | "cancel") {
    if (!job || !mutable || command.uncertain || command.busy) throw new Error("This import is read-only. Refresh its recorded status before continuing.");
    if (action === "apply" && (!reviewed || !ready || changed)) throw new Error("Review the validated preview before applying.");
    setError(""); setSuccess(""); setReviewedHash("");
    try {
      const result = await command.write<AppliedResult | { state: string }>(`${path}/${action}?${scope}`, action === "apply" ? applyBody(job) : undefined);
      setSuccess(action === "validate" ? "Validation complete. Review the recorded row results below." : action === "cancel" ? "Import cancelled. No import changes were applied." : `Import applied atomically. ${"applied_operations" in result ? result.applied_operations : ""} operations recorded.`);
      if (action === "validate") setChanged(false);
      setPage(1); rows.reload(); read.reload();
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && ["IMPORT_CHANGED", "IMPORT_NOT_VALIDATED"].includes(String(error.code))) {
        setChanged(true);
        read.reload(); rows.reload();
      }
      throw error;
    }
  }
  return <div className="p3-import-stack">
    <div className="p3-import-actions"><WorkspaceLink href={base}>Import history</WorkspaceLink><button className="button button-secondary" type="button" disabled={command.busy || read.loading} onClick={refresh}>Refresh recorded status</button></div>
    <ReadStatus read={read} />
    {job && !read.loading && (!correctScope ? <Notice tone="error">This import is not available in the selected business workspace.</Notice> : <>
      <Panel title={`${importNames[job.type]} import`} description="Validation previews the whole file. Apply revalidates it and commits all operations together, or none.">
        <div className="p3-import-stack">
          <dl className="p3-import-meta"><dt>Import ID</dt><dd className="p3-import-id">{job.id}</dd><dt>Status</dt><dd><Status value={job.state} /></dd><dt>Uploaded</dt><dd>{date(job.created_at)}</dd><dt>Validated</dt><dd>{job.validated_at ? date(job.validated_at) : "Not yet validated"}</dd><dt>Rows</dt><dd>{summaryText(job.summary)}</dd></dl>
          {command.uncertain && <UncertainNotice />}
          {error && <Notice tone="error">{error}</Notice>}
          {success && <Notice tone="success">{success}</Notice>}
          {changed && <Notice tone="error">The reviewed data changed or is no longer validated. Refresh the recorded status, validate again and review the new preview. No partial import was applied.</Notice>}
          {job.created_by !== profile.id && !closed && <Notice>This import is read-only. Only the uploader can validate, apply or cancel it.</Notice>}
          {job.created_by === profile.id && !mutable && !closed && <Notice>Changes are unavailable. Buyer members and supplier owners need an active business to change their own uploads.</Notice>}
          {job.state === "invalid" && <Notice tone="error">{job.summary?.file_error ? "The CSV file could not be parsed. Review the file error below." : "Some rows are invalid. Review their field errors below."} Correct the CSV and upload a new file. This upload cannot be edited.</Notice>}
          {job.state === "applied" && <Notice tone="success">This import has already been applied{job.applied_result ? ` with ${job.applied_result.applied_operations} operations` : ""}. Applying again is unavailable here. {canUpload(company) && (job.type === "buyer_order" ? <WorkspaceLink href={`/workspaces/${company.company_id}/cart`}>Review cart</WorkspaceLink> : <WorkspaceLink href={`/workspaces/${company.company_id}/products`}>Review catalogue</WorkspaceLink>)}</Notice>}
          {job.state === "cancelled" && <Notice>This import is closed. Cancelling did not reverse any earlier, separate changes.</Notice>}
          {mutable && <div className="p3-import-actions"><button type="button" className={`button ${ready && !changed ? "button-secondary" : "button-primary"}`} disabled={command.busy || command.uncertain} onClick={() => void mutate("validate").catch(error => setError(message(error)))}>{command.busy ? "Working…" : job.validated_at ? "Validate again" : "Validate CSV"}</button><button className="button button-secondary" type="button" disabled={command.busy || command.uncertain} onClick={() => setModal("cancel")}>Cancel import</button></div>}
        </div>
      </Panel>
      <Panel title="Row results" description="Row numbers include the header. Source line is the line where the CSV record ends; quoted cells may span multiple lines.">
        <ReadStatus read={rows} />
        {rows.data && !rows.loading && <div className="p3-import-stack">
          {rows.data.items.length ? <Table caption="Import validation rows" headers={["Row", "Source line", "Result", "Preview and field errors"]}>{rows.data.items.map(row => <tr key={row.row_number}><td>{row.row_number}</td><td>{row.source_line}</td><td>{row.valid ? "Valid" : "Invalid"}</td><td>{row.errors.length > 0 && <ul className="p3-import-errors">{row.errors.map((error, index) => <li key={`${error.field}/${index}`}><strong>{error.field}</strong>: {error.message} <span className="field-hint">({error.code})</span></li>)}</ul>}{row.preview ? <RowPreview preview={row.preview} type={job.type} /> : row.valid ? "No preview recorded" : null}</td></tr>)}</Table> : <Empty title="No row results yet">{job.state === "cancelled" ? "This file was cancelled before row results were recorded." : "Validate the uploaded CSV to check every row without applying changes."}</Empty>}
          <ImportPagination result={rows.data} onChange={setPage} />
          {mutable && ready && rows.data.items.length > 0 && <div className="p3-import-review">
            <label className="p3-import-check" htmlFor={reviewId}><input id={reviewId} type="checkbox" checked={reviewed} disabled={command.busy || command.uncertain || changed} onChange={event => setReviewedHash(event.target.checked ? job.validation_hash! : "")} /><span>I reviewed all row previews and accept applying the complete file.</span></label>
            <p>{job.type === "buyer_order" ? "All configured quantities will be applied to your cart. No order is placed and no payment is taken." : job.type === "price_tiers" ? "Each included SKU’s entire price schedule will be replaced." : "All included SKUs will be created or updated as drafts."} Current prices, stock and product rules are checked again on apply.</p>
            <div className="p3-import-actions"><button type="button" className="button button-primary" disabled={!reviewed || command.busy || command.uncertain || changed} onClick={() => setModal("apply")}>Apply complete import</button></div>
          </div>}
        </div>}
      </Panel>
      {job.state === "invalid" && canUpload(company) && <div className="p3-import-actions"><WorkspaceLink href={`${base}/new`} className="button button-secondary">Upload corrected CSV</WorkspaceLink></div>}
      <Confirmation open={modal !== null} title={modal === "apply" ? "Apply this complete import?" : "Cancel this import?"} label={modal === "apply" ? "Apply import" : "Cancel import"} onCancel={() => setModal(null)} onConfirm={async () => {
        try { await mutate(modal === "apply" ? "apply" : "cancel"); }
        catch (error) { setError(message(error)); }
        finally { setModal(null); }
      }}>
        <p>{modal === "apply" ? `Apply all ${job.summary?.total ?? 0} validated rows atomically. ${job.type === "buyer_order" ? "Matching configured cart quantities will be replaced. This does not place an order." : job.type === "price_tiers" ? "Included SKUs’ complete price schedules will be replaced." : "Included products will be created or updated as drafts."}` : "Close this upload without applying it. Applied imports cannot be cancelled. You will need a new upload to continue."}</p>
      </Confirmation>
    </>)}
  </div>;
}

function RowPreview({ preview, type }: { preview: Record<string, unknown>; type: ImportJob["type"] }) {
  const value = (key: string) => typeof preview[key] === "string" || typeof preview[key] === "number" ? String(preview[key]) : "Not recorded";
  const money = (key: string) => typeof preview[key] === "string" && Number.isFinite(Number(preview[key])) ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(Number(preview[key])) : "Not recorded";
  return <div className="p3-import-row-preview">
    {type === "buyer_order" ? <><strong>{value("name")}</strong><p>SKU: {value("sku")}. Quantity: {value("quantity")} {value("unit")}.</p><p>Unit price: {money("unit_price")}. Subtotal: {money("subtotal")}. Tax: {money("tax")}. Total: {money("total")}.</p><p>{preview.in_stock === true ? "Available at validation" : "Stock unavailable"}. Available quantity: {preview.available_quantity === null ? "Not stock-tracked" : value("available_quantity")}.</p></> : type === "catalogue" ? <p><strong>{value("sku")}</strong>: {preview.action === "create_draft" ? "Create draft" : "Update draft"}</p> : <p><strong>{value("sku")}</strong>. From {value("min_quantity")}: {money("unit_price")} per unit.</p>}
    <details><summary>{type === "buyer_order" ? "Configuration and full preview" : "Full validated preview"}</summary><pre>{JSON.stringify(preview, null, 2)}</pre></details>
  </div>;
}

"use client";
import { useEffect, useState } from "react";
import { WorkspaceLink as Link } from "./navigation";
import { api, date, downloadFile, message } from "./api";
import type { Membership, Page, Profile, Verification } from "./api";
import { ActionForm, Empty, Loading, Notice, Panel, ReadFailure, Status, Table } from "./ui";
import { Pagination } from "./business-settings";

function Evidence({ verification }: { verification: Verification }) {
  const [error, setError] = useState(""), [busy, setBusy] = useState("");
  return <div className="evidence-detail"><dl className="detail-list"><div><dt>Submitted</dt><dd>{date(verification.submitted_at)}</dd></div><div><dt>Status</dt><dd><Status value={verification.state} /></dd></div><div><dt>Reviewed</dt><dd>{date(verification.reviewed_at)}</dd></div>{verification.note && <div><dt>Reviewer feedback</dt><dd>{verification.note}</dd></div>}</dl>
    {error && <Notice tone="error">{error}</Notice>}
    <ul className="evidence-files">{verification.files?.map(file => <li key={file.id}><span>{file.filename}<small>{(file.expected_size / 1024).toFixed(1)} KB</small></span><button className="button button-secondary" type="button" disabled={busy === file.id || file.state !== "ready"} onClick={async () => { setBusy(file.id); setError(""); try { await downloadFile(file.id, file.filename); } catch (err) { setError(message(err)); } finally { setBusy(""); } }}>{busy === file.id ? "Downloading…" : "Download"}</button></li>)}</ul>
  </div>;
}
export function VerificationScreen({ company, reload }: { company: Membership; reload: () => Promise<void> }) {
  const [data, setData] = useState<Page<Verification> | null>(null), [error, setError] = useState(""), [page, setPage] = useState(1);
  const [detail, setDetail] = useState<Verification | null>(null), [uploading, setUploading] = useState(false), [files, setFiles] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { if (detail) document.getElementById("submission-details")?.focus(); }, [detail]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]), [uploadError, setUploadError] = useState("");
  const base = `/companies/${company.company_id}/verifications`;
  async function load() { setError(""); setData(await api<Page<Verification>>(`${base}?page=${page}&limit=10`)); }
  useEffect(() => { load().catch(err => setError(message(err))); }, [base, page]);
  async function upload() {
    if (uploading) return; setUploading(true); setUploadError("");
    try {
      if (!selectedFiles.length) throw new Error("Choose at least one document.");
      if (selectedFiles.length + files.length > 10) throw new Error("You can submit up to 10 documents.");
      for (const file of selectedFiles) {
        if (file.size > 4 * 1024 * 1024 || file.size < 12) throw new Error(`${file.name}: use a file between 12 bytes and 4 MiB.`);
        if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/.test(file.name) || file.name.includes("..")) throw new Error(`${file.name}: use a simple filename with letters, numbers, spaces, dashes or underscores.`);
        const intent = await api<{ id: string }>("/files/uploads", { method: "POST", body: { company_id: company.company_id, filename: file.name, mime_type: file.type, size: file.size, purpose: "verification" } });
        const response = await fetch(`/api/browser/files/${intent.id}/content`, { method: "PUT", credentials: "same-origin", headers: { "x-pt-browser": "1", "content-type": file.type }, body: file, signal: AbortSignal.timeout(30_000) });
        if (!response.ok) { const payload = await response.json(); throw new Error(payload.error?.message ?? "The upload failed. Try again."); }
        await api(`/files/${intent.id}/confirm`, { method: "POST" });
        setFiles(previous => [...previous, { id: intent.id, name: file.name }]);
        setSelectedFiles(previous => previous.filter(item => item !== file));
      }
    } catch (err) { setUploadError(message(err)); }
    finally { setUploading(false); }
  }
  const canSubmit = company.role === "owner" && !["pending", "approved"].includes(company.verification_status);
  if (error && !data) return <><Notice tone="error">{error}</Notice><ReadFailure retry={() => { void load().catch(err => setError(message(err))); }} /></>;
  return <div className="settings-stack">
    <Notice tone={company.verification_status === "approved" ? "success" : "info"} title={company.verification_status === "approved" ? "Your business is verified." : company.verification_status === "pending" ? "Your documents are under review." : "Help us verify your business."}>{company.verification_status === "approved" ? "Your workspace can use verified purchasing or product publication workflows." : company.verification_status === "pending" ? "No further submission is needed. Any review feedback will appear in your history below." : "Submit business registration or tax documents that match your registered details. An administrator will review them."}</Notice>
    {error && <Notice tone="error">{error}</Notice>}
    {canSubmit && <Panel title="Submit business documents" description="Private documents, accessible only to authorised business members and administrators.">
      <div className="upload-area"><label htmlFor="verification-files">Choose evidence files</label><input id="verification-files" type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx" multiple disabled={uploading} onChange={event => setSelectedFiles(Array.from(event.target.files ?? []))} /><p>PDF, PNG, JPEG, WebP or XLSX. Up to 4 MiB each, 10 documents per submission.</p>{selectedFiles.length > 0 && <p>{selectedFiles.length} {selectedFiles.length === 1 ? "file" : "files"} selected</p>}<button className="button button-secondary" type="button" disabled={!selectedFiles.length || uploading} onClick={upload}>{uploading ? "Uploading & checking…" : "Upload documents"}</button></div>
      {uploadError && <Notice tone="error">{uploadError}</Notice>}
      {!!files.length && <><ul className="evidence-files">{files.map(file => <li key={file.id}><span>{file.name}<small>Uploaded and checked</small></span><button type="button" className="text-button" disabled={uploading} onClick={async () => { try { await api(`/files/${file.id}`, { method: "DELETE" }); setFiles(previous => previous.filter(item => item.id !== file.id)); } catch (err) { setUploadError(message(err)); } }}>Remove</button></li>)}</ul><ActionForm submit="Submit for review" onSave={async () => { if (uploading) throw new Error("Wait for uploads to finish."); await api(base, { method: "POST", body: { file_ids: files.map(item => item.id) } }); setFiles([]); await reload(); await load(); }}><p className="field-hint">Check your business name and tax details before submitting. You cannot replace evidence while a review is pending.</p></ActionForm></>}
    </Panel>}
    {company.role !== "owner" && <Notice>A business owner must upload documents and submit them for review.</Notice>}
    <Panel title="Verification history" description="Every submission keeps its original evidence and review note.">
      {!data ? <Loading /> : !data.items.length ? <Empty title="No submissions yet.">Your business verification history will appear here.</Empty> : <><Table caption="Verification submissions" headers={["Submitted", "Status", "Feedback", "Details"]}>{data.items.map(item => <tr key={item.id}><td>{date(item.submitted_at)}</td><td><Status value={item.state} /></td><td className="table-note">{item.note ?? "Awaiting review"}</td><td><button className="text-button" type="button" onClick={async () => { try { setDetail(await api<Verification>(`${base}/${item.id}`)); } catch (err) { setError(message(err)); } }}>View documents</button></td></tr>)}</Table><Pagination data={data} onPage={setPage} /></>}
    </Panel>
    {detail && <div id="submission-details" tabIndex={-1}><Panel title="Submission details" action={<button className="text-button" type="button" onClick={() => setDetail(null)}>Close</button>}><Evidence verification={detail} /></Panel></div>}
  </div>;
}
export function AdminVerifications({ profile, verificationId }: { profile: Profile; verificationId?: string }) {
  const [data, setData] = useState<Page<Verification> | null>(null), [error, setError] = useState(""), [page, setPage] = useState(1), [state, setState] = useState("pending");
  const [detail, setDetail] = useState<Verification | null>(null);
  async function load() {
    setError("");
    if (verificationId) setDetail(await api<Verification>(`/admin/verifications/${verificationId}`));
    else setData(await api<Page<Verification>>(`/admin/verifications?state=${state}&page=${page}&limit=10`));
  }
  useEffect(() => { load().catch(err => setError(message(err))); }, [verificationId, state, page]);
  if (error && !data && !detail) return <><Notice tone="error">{error}</Notice><ReadFailure retry={() => { void load().catch(err => setError(message(err))); }} /></>;
  if (verificationId) return <div className="settings-stack"><Link className="text-button" href="/workspaces/admin/verifications">Back to reviews</Link>{error && <Notice tone="error">{error}</Notice>}{!detail ? <Loading /> : <><Panel title={detail.name ?? "Business verification"} description={`${detail.kind === "supplier" ? "Supplier" : "Buyer"} business`}><Evidence verification={detail} /></Panel>
    {detail.state === "pending" && (detail.submitted_by === profile.id ? <Notice>You cannot review a submission you made yourself. Another administrator must review it.</Notice> : <Panel title="Review decision" description="Your note will be visible to the business. Explain any changes clearly."><ActionForm submit="Record decision" onSave={async data => {
      await api(`/admin/verifications/${verificationId}/decision`, { method: "POST", body: { decision: data.get("decision"), note: data.get("note") } }); await load();
    }}><div className="app-field"><label htmlFor="review-decision">Decision</label><select id="review-decision" name="decision" required defaultValue=""><option value="" disabled>Select a decision</option><option value="approved">Approve business</option><option value="changes_requested">Request changes</option><option value="rejected">Reject submission</option></select></div><div className="app-field"><label htmlFor="review-note">Review note</label><textarea id="review-note" name="note" rows={4} required minLength={1} maxLength={2000} placeholder="Explain the decision and any next steps." /></div></ActionForm></Panel>)}
  </>}</div>;
  return <div className="settings-stack">{error && <Notice tone="error">{error}</Notice>}<Panel title="Business verification queue" description="Oldest submissions first, so no business gets overlooked." action={<div className="queue-filter"><label htmlFor="review-filter" className="sr-only">Filter review status</label><select id="review-filter" value={state} onChange={event => { setState(event.target.value); setPage(1); setData(null); }}>{["pending", "approved", "changes_requested", "rejected"].map(value => <option key={value} value={value}>{value.replaceAll("_", " ").replace(/^./, char => char.toUpperCase())}</option>)}</select></div>}>
    {!data ? <Loading /> : data.items.length ? <><Table caption="Business verification queue" headers={["Business", "Type", "Submitted", "Status", "Action"]}>{data.items.map(item => <tr key={item.id}><td><strong>{item.name}</strong></td><td>{item.kind === "supplier" ? "Supplier" : "Buyer"}</td><td>{date(item.submitted_at)}</td><td><Status value={item.state} /></td><td><Link href={`/workspaces/admin/verifications/${item.id}`} className="button button-secondary">{item.state === "pending" ? "Review" : "View decision"}</Link></td></tr>)}</Table><Pagination data={data} onPage={setPage} /></> : <Empty title={state === "pending" ? "You’re up to date." : "No matching submissions."}>{state === "pending" ? "New business submissions will appear here for review." : "Choose another status to see more submissions."}</Empty>}
  </Panel></div>;
}

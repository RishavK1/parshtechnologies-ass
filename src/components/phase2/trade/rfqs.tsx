"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, downloadFile, message, type Membership, type Page } from "../../workspace/api";
import { WorkspaceLink } from "../../workspace/navigation";
import { ActionForm, Empty, Field, Notice, Panel, Status, Table, Confirmation } from "../../workspace/ui";
import { Pagination } from "../../workspace/business-settings";
import { cleanLines, Configuration, LineEditor, money, Paged, ReadState, root, Select, TermsSummary, TextArea, text, time, useCommand, useRead, type Line, type Product, type Terms } from "./shared";

type RFQ = { id: string; buyer_id: string; supplier_id: string; specs: string; target_price: string | null; deadline: string; items: Line[]; state: string; current_version: number; attachments?: { file_id: string; filename?: string }[] };
type Offer = Terms & { version: number; rfq_id: string };
type ThreadMessage = { id: string; actor_id: string; message: string; kind: string; created_at: string; parent_id: string | null };

export function RfqScreens({ company, segments }: { company: Membership; segments: string[] }) {
  if (segments[0] === "new") return company.kind === "buyer" ? <RfqDraft company={company} /> : <Notice>Only a buyer business can create an RFQ.</Notice>;
  if (segments[0]) return <RfqDetail key={segments.join("/")} company={company} id={segments[0]} offerMode={segments[1] === "offer"} />;
  return <Panel title="Requests for quotation" description="Draft requirements, compare offer versions and keep negotiations in one thread." action={company.kind === "buyer" ? <WorkspaceLink className="button button-primary" href={`${root(company)}/rfqs/new`}>Create RFQ</WorkspaceLink> : undefined}>
    <Paged<RFQ> path={`/rfqs?company_id=${company.company_id}`} empty={<Empty title="No requests for quotation yet">Submitted requests and their current negotiation state appear here.</Empty>}>{items => <Table caption="Requests for quotation" headers={["Request", "State", "Deadline", "Current offer", "Action"]}>{items.map(row => <tr key={row.id}><td>{row.specs.slice(0, 100)}<small className="field-hint">Reference {row.id}</small></td><td><Status value={row.state} /></td><td>{time(row.deadline)}</td><td>{row.current_version ? `Version ${row.current_version}` : "No offer"}</td><td><WorkspaceLink href={`${root(company)}/rfqs/${row.id}`}>View request</WorkspaceLink></td></tr>)}</Table>}</Paged>
  </Panel>;
}

function RfqDraft({ company, draft, reload, onDirty }: { company: Membership; draft?: RFQ; reload?: () => void; onDirty?: (dirty: boolean) => void }) {
  const [supplierId, setSupplierId] = useState(draft?.supplier_id ?? ""), [supplierPage, setSupplierPage] = useState(1);
  const suppliers = useRead<Page<{ company_id: string; public_name: string }>>(draft ? null : `/suppliers?page=${supplierPage}&limit=10`);
  const [items, setItems] = useState<Line[]>(draft?.items ?? []);
  const [files, setFiles] = useState<{ file_id: string; filename?: string }[]>(draft?.attachments ?? []);
  const [uploadError, setUploadError] = useState(""), [uploading, setUploading] = useState(false);
  const [selected, setSelected] = useState<File[]>([]);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [prefilling, setPrefilling] = useState(!draft), [prefillError, setPrefillError] = useState(""), [supplierName, setSupplierName] = useState("");
  useEffect(() => {
    if (draft) return;
    let active = true;
    const query = new URLSearchParams(window.location.search);
    const productId = query.get("product_id"), supplier = query.get("supplier_id");
    if (!productId && !supplier) { setPrefilling(false); return; }
    if (!productId || !supplier) { setPrefillError("The catalogue link is incomplete. Choose a supplier and product below."); setPrefilling(false); return; }
    Promise.all([
      api<Product>(`/products/${encodeURIComponent(productId)}?buyer_company_id=${encodeURIComponent(company.company_id)}`),
      api<{ company_id: string; public_name: string }>(`/suppliers/${encodeURIComponent(supplier)}`),
    ]).then(([product, supplier]) => {
      if (!active) return;
      if (product.supplier_id !== supplier.company_id) throw new Error("The product does not belong to the supplier in that link. Select a matching supplier and product below.");
      setSupplierId(supplier.company_id); setSupplierName(supplier.public_name);
      setItems([{ product_id: product.id, name: product.name, quantity: product.rules?.moq ?? "1", configuration: {} }]);
    }).catch(error => { if (active) setPrefillError(message(error)); }).finally(() => { if (active) setPrefilling(false); });
    return () => { active = false; };
  }, [draft, company.company_id]);
  async function upload() {
    if (uploading) return;
    setUploading(true); setUploadError("");
    try {
      if (selected.length + files.length > 10) throw new Error("Attach up to 10 files per RFQ.");
      for (const file of selected) {
        const types: Record<string, string> = { pdf: "application/pdf", png: "image/png", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
        const mime = types[file.name.split(".").pop()?.toLowerCase() ?? ""];
        if (!mime || file.size < 12 || file.size > 4 * 1024 * 1024) throw new Error(`${file.name}: use a PDF, PNG or XLSX between 12 bytes and 4 MiB.`);
        if (!/^[A-Za-z0-9][A-Za-z0-9._ -]{0,159}$/.test(file.name) || file.name.includes("..")) throw new Error("Use simple filenames with letters, numbers, spaces, dashes or underscores.");
        const intent = await api<{ id: string }>("/files/uploads", { method: "POST", body: { company_id: company.company_id, purpose: "rfq", filename: file.name, mime_type: mime, size: file.size } });
        const response = await fetch(`/api/browser/files/${intent.id}/content`, { method: "PUT", credentials: "same-origin", headers: { "x-pt-browser": "1", "content-type": mime }, body: file });
        if (!response.ok) throw new Error("The attachment upload failed. No unconfirmed attachment will be saved.");
        await api(`/files/${intent.id}/confirm`, { method: "POST" });
        setFiles(previous => [...previous, { file_id: intent.id, filename: file.name }]);
        onDirty?.(true);
        setSelected(previous => previous.filter(item => item !== file));
      }
    } catch (error) { setUploadError(message(error)); }
    finally { setUploading(false); }
  }
  if (prefilling) return <ReadState error="" retry={() => {}} />;
  return <Panel className="p2-trade-form" title={draft ? "Edit RFQ draft" : "Create RFQ draft"} description="Choose one supplier and describe what you need. Saving a draft does not send it.">
    {prefillError && <Notice tone="error">{prefillError}</Notice>}
    <div onChangeCapture={() => onDirty?.(true)}><ActionForm className="p2-stack" changeKey={JSON.stringify([items, files])} disabled={uploading || !!createdId} submit="Save draft" successMessage="Draft saved. Review it before submitting to the supplier." onSave={async form => {
      if (!items.length) throw new Error("Add at least one configured product.");
      if (!supplierId) throw new Error("Choose a supplier.");
      const body = { specs: text(form, "specs"), deadline: new Date(text(form, "deadline")).toISOString(), target_price: text(form, "target_price") || null, items: cleanLines(items), file_ids: files.map(file => file.file_id) };
      const result = await api<{ id: string }>(draft ? `/rfqs/${draft.id}` : "/rfqs", { method: draft ? "PATCH" : "POST", body: draft ? body : { ...body, buyer_id: company.company_id, supplier_id: supplierId } });
      if (draft) reload?.();
      else setCreatedId(result.id);
      onDirty?.(false);
    }}>
      {draft ? <Notice>The supplier is fixed for this draft. Create another RFQ to request a different supplier.</Notice> : <><Select label="Supplier" required value={supplierId} onChange={event => { setSupplierId(event.target.value); setItems([]); setSupplierName(""); }}><option value="">Choose a supplier</option>{suppliers.data?.items.map(supplier => <option key={supplier.company_id} value={supplier.company_id}>{supplier.public_name}</option>)}{supplierId && !suppliers.data?.items.some(supplier => supplier.company_id === supplierId) && <option value={supplierId}>{supplierName || "Selected supplier"}</option>}</Select>{suppliers.data && <Pagination data={suppliers.data} onPage={setSupplierPage} />}{suppliers.error && <Notice tone="error">{suppliers.error}</Notice>}</>}
      <LineEditor items={items} onChange={lines => { setItems(lines); onDirty?.(true); }} supplierId={supplierId} buyerCompanyId={company.company_id} />
      <TextArea label="Requirements and specifications" name="specs" required maxLength={10000} defaultValue={draft?.specs} />
      <div className="p2-form-grid"><Field label="Target total price (INR, optional)" name="target_price" type="number" min="0" step="0.0001" defaultValue={draft?.target_price ?? ""} /><Field label="Response deadline (your local time)" name="deadline" required type="datetime-local" defaultValue={draft ? localDate(draft.deadline) : ""} /></div>
      <div className="p2-stack"><h3>Supporting files</h3><p className="field-hint">PDF, PNG or XLSX. Up to 4 MiB each and 10 attachments. Files remain private to authorised RFQ participants.</p>
        {company.role === "owner" ? <><Field label="Choose supporting files" type="file" accept=".pdf,.png,.xlsx" multiple disabled={uploading} onChange={event => setSelected(Array.from(event.target.files ?? []))} /><button className="button button-secondary" type="button" disabled={uploading || !selected.length} onClick={upload}>{uploading ? "Uploading and checking…" : "Upload supporting files"}</button></> : <Notice>A business owner must upload supporting files. Members can save the RFQ without attachments.</Notice>}
        {uploadError && <Notice tone="error">{uploadError}</Notice>}
        <ul className="evidence-files">{files.map((file, i) => <li key={file.file_id}><span>{file.filename ?? `Attachment ${i + 1}`}</span><button className="text-button" type="button" disabled={uploading} onClick={() => { setFiles(previous => previous.filter(item => item.file_id !== file.file_id)); onDirty?.(true); }}>Detach</button></li>)}</ul>
      </div>
    </ActionForm></div>
    {createdId && <WorkspaceLink className="button button-primary" href={`${root(company)}/rfqs/${createdId}`}>Review saved draft</WorkspaceLink>}
  </Panel>;
}
function localDate(value: string) { const date = new Date(value); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }

function RfqDetail({ company, id, offerMode }: { company: Membership; id: string; offerMode: boolean }) {
  const request = useRead<RFQ>(`/rfqs/${encodeURIComponent(id)}`);
  const [close, setClose] = useState(false), [error, setError] = useState(""), [draftDirty, setDraftDirty] = useState(false);
  const command = useCommand();
  if (!request.data || request.error) return <ReadState error={request.error} retry={request.reload} />;
  const row = request.data, buyer = company.company_id === row.buyer_id;
  if (![row.buyer_id, row.supplier_id].includes(company.company_id)) return <Notice tone="error">This request belongs to a different workspace.</Notice>;
  if (row.state === "draft") return <div className="p2-stack"><RfqDraft key={row.id} company={company} draft={row} reload={request.reload} onDirty={setDraftDirty} /><Panel title="Send request to supplier" description="Submission freezes this draft. Use the negotiation thread to request revisions afterward."><ActionForm submit="Submit RFQ" successMessage="RFQ submitted to the supplier." disabled={draftDirty || company.verification_status !== "approved"} onSave={async () => { if (draftDirty) throw new Error("Save your draft changes before submitting."); await command(`/rfqs/${id}/submit`); request.reload(); }}><p>Review the saved requirements above before sending. Save any edits first.</p>{draftDirty && <Notice>Save your draft changes before submitting this RFQ.</Notice>}{company.verification_status !== "approved" && <Notice>Buyer verification must be approved before submission.</Notice>}</ActionForm></Panel></div>;
  if (offerMode) return buyer ? <Notice>Only the supplier owner can prepare an offer.</Notice> : <OfferEditor company={company} rfq={row} />;
  return <div className="p2-stack">
    <Panel title="Request details" action={<Status value={row.state} />} description={`RFQ reference ${row.id}`}>
      <p className="p2-preserve">{row.specs}</p>
      <dl className="detail-list"><div><dt>Response deadline</dt><dd>{time(row.deadline)}</dd></div><div><dt>Target price</dt><dd>{row.target_price === null ? "Not specified" : money(row.target_price)}</dd></div></dl>
      <Table caption="Requested configured products" headers={["Product", "Quantity", "Configuration"]}>{row.items.map((line, i) => <tr key={i}><td>{line.name ?? `Product ${i + 1}`}<small className="field-hint">{line.product_id}</small></td><td>{line.quantity}</td><td><Configuration value={line.configuration} /></td></tr>)}</Table>
      <ul className="evidence-files">{row.attachments?.map((file, i) => <li key={file.file_id}><span>{file.filename ?? `Attachment ${i + 1}`}</span><button className="text-button" type="button" onClick={() => downloadFile(file.file_id, file.filename ?? `rfq-attachment-${i + 1}`).catch(error => setError(message(error)))}>Download attachment</button></li>)}</ul>
      {!buyer && company.role === "owner" && company.verification_status === "approved" && ["open", "offered", "changes_requested"].includes(row.state) && <WorkspaceLink className="button button-primary" href={`${root(company)}/rfqs/${id}/offer`}>Prepare next offer</WorkspaceLink>}
      {!["accepted", "closed"].includes(row.state) && (buyer || company.role === "owner") && <button className="button button-secondary" type="button" onClick={() => setClose(true)}>Close RFQ</button>}
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
    <Panel title="Offer version history" description="Only the exact current, unexpired version can be accepted. Previous versions remain read-only.">
      <Paged<Offer> key={`${row.current_version}-${row.state}`} path={`/rfqs/${id}/offers`} empty={<Empty title="No supplier offer yet">The supplier can respond with a versioned offer before the deadline.</Empty>}>{offers => <div className="p2-stack">{offers.map(offer => <OfferView key={offer.id} company={company} rfq={row} offer={offer} buyer={buyer} reload={request.reload} />)}</div>}</Paged>
    </Panel>
    <Panel title="Negotiation history"><Thread key={`${id}-${row.state}-${row.current_version}`} rfq={row} buyer={buyer} reload={request.reload} /></Panel>
    <Confirmation open={close} title="Close this RFQ?" label="Close RFQ" onCancel={() => setClose(false)} onConfirm={async () => { await command(`/rfqs/${id}/close`); request.reload(); }}>No further offer or message can be added after closing. Accepted RFQs cannot be closed.</Confirmation>
  </div>;
}

function OfferView({ company, rfq, offer, buyer, reload }: { company: Membership; rfq: RFQ; offer: Offer; buyer: boolean; reload: () => void }) {
  const router = useRouter(), command = useCommand();
  const current = offer.version === rfq.current_version;
  const eligible = current && ["offered", "accepted"].includes(rfq.state) && company.verification_status === "approved";
  return <section className="p2-stack"><h3>Version {offer.version}{current ? " (current)" : " (previous)"}</h3><p>Expires {time(offer.expires_at)}</p><TermsSummary snapshot={offer.snapshot} />
    {buyer && eligible && <ActionForm submit={rfq.state === "accepted" ? "Continue accepted offer to checkout" : `Accept exact version ${offer.version}`} successMessage="Acceptance recorded." onSave={async form => {
      if (form.get("confirm") !== "on") throw new Error("Confirm that you have reviewed this exact version.");
      const exact = await api<Offer>(`/offers/${offer.id}`);
      if (exact.version !== rfq.current_version || exact.id !== offer.id) { reload(); throw new Error("The current offer changed. Review the new terms before accepting."); }
      try {
        const accepted = await command<{ id: string }>(`/offers/${offer.id}/accept`);
        router.push(`${root(company)}/checkouts/new/${accepted.id}`);
      } catch (error) { reload(); throw error; }
    }}><label className="checkbox-field"><input type="checkbox" name="confirm" required />I have reviewed version {offer.version}, including configured quantities, tax and delivery. I am the owner or a designated purchase approver.</label><p className="field-hint">The server rechecks the current version, expiry and your purchase authority. An acceptance does not take payment.</p></ActionForm>}
  </section>;
}

function Thread({ rfq, buyer, reload }: { rfq: RFQ; buyer: boolean; reload: () => void }) {
  const [revision, setRevision] = useState(0), [reply, setReply] = useState<string | null>(null);
  return <div className="p2-stack"><Paged<ThreadMessage> key={revision} path={`/rfqs/${rfq.id}/messages`} empty={<Empty title="No messages yet">Use this thread to discuss requirements without changing accepted terms.</Empty>}>{items => <ol className="p2-thread">{items.map(item => <li key={item.id}><div><strong>{item.kind.replaceAll("_", " ")}</strong> <time dateTime={item.created_at}>{time(item.created_at)}</time></div><small className="field-hint">Participant {item.actor_id}{item.parent_id ? " (reply in thread)" : ""}</small><p className="p2-preserve">{item.message}</p>{!["draft", "closed"].includes(rfq.state) && <button className="text-button" type="button" onClick={() => setReply(item.id)}>Reply to this message</button>}</li>)}</ol>}</Paged>
    {!["draft", "closed"].includes(rfq.state) && <ActionForm submit={reply ? "Send reply" : "Send message"} successMessage="Message sent." onSave={async (form, element) => { await api(`/rfqs/${rfq.id}/messages`, { method: "POST", body: { message: text(form, "message"), parent_id: reply } }); element.reset(); setReply(null); setRevision(value => value + 1); }}><TextArea label="Message to the other business" name="message" required maxLength={5000} />{reply && <button type="button" className="text-button" onClick={() => setReply(null)}>Cancel reply</button>}</ActionForm>}
    {buyer && rfq.state === "offered" && <ActionForm submit="Request a revised offer" successMessage="Revision requested. Wait for a new supplier offer before accepting." onSave={async form => { await api(`/rfqs/${rfq.id}/change-requests`, { method: "POST", body: { message: text(form, "revision") } }); reload(); }}><TextArea label="Changes needed in the current offer" name="revision" required maxLength={5000} /></ActionForm>}
  </div>;
}

function OfferEditor({ company, rfq }: { company: Membership; rfq: RFQ }) {
  const command = useCommand();
  const [items, setItems] = useState<Line[]>(rfq.items.map(item => ({ ...item, unit_price: "" })));
  const [created, setCreated] = useState(false);
  if (company.role !== "owner" || company.verification_status !== "approved") return <Notice>An approved supplier owner must issue offers.</Notice>;
  if (!["open", "offered", "changes_requested"].includes(rfq.state)) return <Notice>This RFQ is not open to another offer.</Notice>;
  return <Panel className="p2-trade-form" title={`Prepare offer version ${rfq.current_version + 1}`} description="Every offer is an immutable version. Prices apply to the selected configuration and quantity.">
    <ActionForm submit="Issue versioned offer" changeKey={JSON.stringify(items)} disabled={created} successMessage="Offer version issued. Return to the request to review the frozen terms." onSave={async form => {
      const body = { items: items.map(line => ({ ...cleanLines([line])[0], unit_price: line.unit_price })), delivery_fee: text(form, "delivery_fee") || undefined, delivery_tax_bps: Math.round(Number(text(form, "delivery_tax")) * 100), message: text(form, "message"), ...(text(form, "expiry") ? { expires_at: new Date(text(form, "expiry")).toISOString() } : {}) };
      await command(`/rfqs/${rfq.id}/offers`, body); setCreated(true);
    }}><LineEditor supplierId={rfq.supplier_id} items={items} onChange={setItems} prices fixedProducts /><Notice>Product tax treatment is configured in the catalogue. Unit prices use that product’s inclusive or exclusive tax setting. Delivery tax is separate.</Notice><div className="p2-form-grid"><Field label="Delivery charge before tax (INR)" name="delivery_fee" type="number" min="0" step="0.01" hint="Leave blank to use configured supplier delivery terms." /><Field label="Delivery tax rate (%)" name="delivery_tax" type="number" min="0" max="100" step="0.01" defaultValue="0" /><Field label="Offer expiry (local time, optional)" name="expiry" type="datetime-local" max={localDate(rfq.deadline)} hint="No later than seven days from now or the RFQ deadline, whichever is sooner." /></div><TextArea label="Note explaining this offer" name="message" required maxLength={5000} /><label className="checkbox-field"><input type="checkbox" required />I have checked the negotiated prices, configuration, delivery charges and expiry.</label></ActionForm>
    <WorkspaceLink href={`${root(company)}/rfqs/${rfq.id}`}>{created ? "Review issued offer" : "Back to request and version history"}</WorkspaceLink>
  </Panel>;
}

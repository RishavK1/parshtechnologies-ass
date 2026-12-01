"use client";

import { useState } from "react";
import { downloadDocument, message } from "../../workspace/api";
import { ActionForm, Empty, Notice, Panel, Status, Table } from "../../workspace/ui";
import { date } from "../../workspace/api";
import { documentEligible, words } from "./model";
import type { DocumentType, OrderDetail, OrderDocument } from "./model";
import { ReadState, Select, useCommand, useRead } from "./shared";

const types: DocumentType[] = ["purchase_order", "proforma", "invoice", "receipt", "packing_list"];

export function OrderDocuments({ order, admin, disabled = false }: { order: OrderDetail; admin: boolean; disabled?: boolean }) {
  const read = useRead<OrderDocument[]>(`/orders/${order.id}/documents`);
  const [type, setType] = useState<DocumentType>("purchase_order");
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState("");
  const command = useCommand();
  const hasIdentity = !!order.snapshot.buyer_business && !!order.snapshot.supplier_business;
  async function download(doc: OrderDocument) {
    setError(""); setDownloading(doc.id);
    try {
      await downloadDocument(doc.id, doc.filename);
    } catch (error) { setError(message(error)); read.reload(); }
    finally { setDownloading(""); }
  }
  return <Panel title="Documents" description="Documents are generated asynchronously. Refresh to check readiness." action={<button className="button button-secondary" type="button" disabled={read.loading} onClick={read.reload}>Refresh documents</button>}>
    <div className="p2-stack">
      <ReadState {...read} retry={read.reload} />
      {error && <Notice tone="error">{error}</Notice>}
      {read.data && (read.data.length ? <Table caption="Order documents" headers={["Document", "Version", "Status", "Requested", "File", "Action"]}>{read.data.map(doc => <tr key={doc.id}><td>{words(doc.type)}</td><td>{doc.version}</td><td><Status value={doc.state} />{doc.error_code && <p>{words(doc.error_code)}</p>}</td><td>{date(doc.created_at)}</td><td>{doc.filename}</td><td>{["generated", "superseded"].includes(doc.state) ? <button className="button button-secondary" type="button" disabled={!!downloading || disabled || read.loading || !!read.error} onClick={() => void download(doc)}>{downloading === doc.id ? "Downloading…" : "Download PDF"}</button> : doc.state === "failed" && admin ? <ActionForm submit="Retry generation" disabled={disabled || read.loading || !!read.error} warnOnLeave={false} successMessage="Generation retry queued." onSave={async () => { await command(`/admin/documents/${doc.id}/retry`); read.reload(); }}><span>Retry this failed document.</span></ActionForm> : <span>{doc.state === "failed" ? "Ask an administrator to retry." : "Not ready for download."}</span>}</td></tr>)}</Table> : <Empty title="No documents requested">Request an eligible document below.</Empty>)}
      {!hasIdentity && <Notice>This historical order has no frozen business identity. New documents cannot be generated without inventing missing information.</Notice>}
      <div className="p2-form-rail"><ActionForm submit="Request document" disabled={disabled || !hasIdentity || read.loading || !!read.error || !documentEligible(type, order.state, order.funding)} successMessage="Request recorded. Refresh document status to check progress." onSave={async () => { await command(`/orders/${order.id}/documents`, { type }); read.reload(); }}>
        <Select label="Document type" value={type} onChange={value => setType(value as DocumentType)}>{types.map(value => <option key={value} value={value} disabled={!documentEligible(value, order.state, order.funding)}>{words(value)}</option>)}</Select>
        {!documentEligible(type, order.state, order.funding) && <Notice>This document is unavailable at the current order stage.</Notice>}
        <p className="field-hint">Receipts require confirmed gateway or bank funding. Packing lists require a packed order. Existing documents keep their version and identity.</p>
      </ActionForm></div>
    </div>
  </Panel>;
}

"use client";

import { useEffect, useId, useRef, useState } from "react";
import { api, downloadFile, message, uploadPrivateFile } from "../../workspace/api";
import { ActionForm, Field, Notice, Panel, Table } from "../../workspace/ui";
import { Check, ReadState, Select, useSupplierRead } from "./common";
import type { CategoryDetail, Product, ProductFile } from "./model";
import { fileAssociations } from "./model";
import { addNavigationBlock } from "../../workspace/guard";

export function ProductFiles({ product, onChanged }: { product: Product; onChanged: () => void }) {
  const read = useSupplierRead<ProductFile[]>(`/supplier/products/${product.id}/files`);
  const category = useSupplierRead<CategoryDetail>(`/categories/${product.category_id}`);
  if (!read.data) return <ReadState error={read.error} retry={read.reload} />;
  return <FilesForm product={product} initial={read.data} requiredTypes={category.data?.rules.required_compliance ?? []} onChanged={onChanged} />;
}
function FilesForm({ product, initial, requiredTypes, onChanged }: { product: Product; initial: ProductFile[]; requiredTypes: string[]; onChanged: () => void }) {
  const [files, setFiles] = useState<ProductFile[]>(initial), [names, setNames] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<File | null>(null), [purpose, setPurpose] = useState<"product_image" | "compliance">("product_image");
  const [complianceType, setComplianceType] = useState(""), [uploading, setUploading] = useState(false), [error, setError] = useState(""), [downloading, setDownloading] = useState("");
  const [uploadedIds, setUploadedIds] = useState<string[]>([]);
  const inputId = useId(), saveBaseline = useRef(JSON.stringify(initial)), activeUpload = useRef(false);
  const dirty = JSON.stringify(files) !== saveBaseline.current;
  useEffect(() => {
    const navigate = (event: Event) => {
      if (activeUpload.current) addNavigationBlock(event, { message: "A private file is uploading. Wait for validation to finish before leaving this view.", hard: true });
      else if (dirty) addNavigationBlock(event, { message: "Your file associations have unsaved changes. Uploaded files will not be attached to the product unless you save." });
    };
    window.addEventListener("pt:before-navigate", navigate);
    return () => window.removeEventListener("pt:before-navigate", navigate);
  }, [dirty]);
  async function upload() {
    if (activeUpload.current) return;
    setError("");
    if (!selected) { setError("Choose a file to upload."); return; }
    if (files.length >= 30) { setError("A product can have up to 30 file associations."); return; }
    if (purpose === "compliance" && !complianceType.trim()) { setError("Enter the compliance type before uploading."); return; }
    activeUpload.current = true; setUploading(true);
    try {
      const result = await uploadPrivateFile(selected, product.supplier_id, purpose);
      setNames(current => ({ ...current, [result.id]: result.filename }));
      setFiles(current => [...current, { file_id: result.id, compliance_type: purpose === "compliance" ? complianceType.trim() : null, public: purpose === "product_image" }]);
      setUploadedIds(current => [...current, result.id]); setSelected(null);
    } catch (err) { setError(message(err)); }
    finally { activeUpload.current = false; setUploading(false); }
  }
  return <div className="p2-supplier-form"><Panel title="Images and compliance files" description="Upload and confirm a file, then save its association. Changing product files returns a published product to draft.">
    {error && <Notice tone="error">{error}</Notice>}
    <ActionForm submit="Save file associations" warnOnLeave={false} disabled={uploading} onSave={async () => {
      if (activeUpload.current) throw new Error("Wait for the upload to finish.");
      const latest = await api<ProductFile[]>(`/supplier/products/${product.id}/files`);
      const canonical = (items: ProductFile[]) => JSON.stringify(items.map(({ file_id, compliance_type, public: visibility }) => ({ file_id, compliance_type, public: visibility })).sort((a, b) => a.file_id.localeCompare(b.file_id)));
      if (canonical(latest) !== canonical(JSON.parse(saveBaseline.current) as ProductFile[])) throw new Error("File associations changed since this view opened. Reopen the Files section to review the latest state before saving.");
      await api(`/supplier/products/${product.id}/files`, { method: "PUT", body: { files: fileAssociations(files) } });
      saveBaseline.current = JSON.stringify(files); onChanged();
    }}>
      <fieldset className="p2-fieldset"><legend>Upload a file</legend>
        <Select label="File purpose" value={purpose} onChange={event => { setPurpose(event.target.value as "product_image" | "compliance"); setSelected(null); }}><option value="product_image">Product image (public)</option><option value="compliance">Compliance document</option></Select>
        {purpose === "compliance" && <><Field label="Compliance type" value={complianceType} maxLength={80} onChange={event => setComplianceType(event.target.value)} hint={requiredTypes.length ? `Required category types: ${requiredTypes.join(", ")}. Use the exact required name.` : "Use the document's compliance type."} /></>}
        <div className="app-field"><label htmlFor={inputId}>Choose {purpose === "product_image" ? "image" : "document"}</label><input id={inputId} key={purpose} type="file" accept={purpose === "product_image" ? ".png,.jpg,.jpeg,.webp" : ".pdf,.png,.jpg,.jpeg,.webp,.xlsx"} disabled={uploading} onChange={event => setSelected(event.target.files?.[0] ?? null)} /><span className="field-hint">12 bytes to 4 MiB. Files are validated by the server. Compliance files remain private unless explicitly shared.</span></div>
        <button className="button button-secondary" type="button" disabled={uploading || !selected} onClick={upload}>{uploading ? "Uploading and checking…" : "Upload and check file"}</button>
      </fieldset>
      <h3>Product file associations</h3>
      {files.length ? <Table caption="Saved and staged product files" headers={["File", "Compliance type", "Visibility", "Actions"]}>{files.map((file, index) => <tr key={file.file_id}>
        <td><div className="table-lines"><span>{names[file.file_id] ?? "Existing product file"}</span><small className="reference-id">{file.file_id}</small>{uploadedIds.includes(file.file_id) && <small>Uploaded in this session</small>}</div></td>
        <td>{file.compliance_type === null ? "Product image" : <Field label={`Compliance type, file ${index + 1}`} value={file.compliance_type} required maxLength={80} onChange={event => setFiles(current => current.map(row => row.file_id === file.file_id ? { ...row, compliance_type: event.target.value } : row))} />}</td>
        <td>{file.compliance_type === null ? "Public image" : <Check checked={file.public} onChange={event => setFiles(current => current.map(row => row.file_id === file.file_id ? { ...row, public: event.target.checked } : row))}>Make public on product</Check>}</td>
        <td><div className="table-actions"><button className="text-button" type="button" disabled={!!downloading || uploading} onClick={async () => {
          setDownloading(file.file_id); setError("");
          try { await downloadFile(file.file_id, names[file.file_id] ?? `product-file-${file.file_id}`); } catch (err) { setError(message(err)); } finally { setDownloading(""); }
        }}>{downloading === file.file_id ? "Downloading…" : "Download"}</button><button className="text-button" type="button" disabled={uploading} onClick={() => setFiles(current => current.filter(row => row.file_id !== file.file_id))}>Detach file {index + 1}</button></div></td>
      </tr>)}</Table> : <p>No files are attached. Upload an image or required compliance document.</p>}
      {dirty && <Notice>File associations have unsaved changes. Uploading alone does not attach a file. Detaching does not delete the stored file.</Notice>}
    </ActionForm>
  </Panel></div>;
}

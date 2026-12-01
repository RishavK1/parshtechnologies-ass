"use client";

import { useState } from "react";
import type { Page } from "../../workspace/api";
import { ActionForm, Confirmation, Empty, Field, Panel } from "../../workspace/ui";
import { WorkspaceLink } from "../../workspace/navigation";
import { Feedback, Pagination, ReadState, root, scoped, SelectField, useCommand, useRead } from "./shared";
import type { Product, Supplier } from "./shared";
import { pageCount } from "./contracts";

type SavedItem = { id: string; product_id: string | null; supplier_id: string | null };
type SavedList = { id: string; buyer_id: string; name: string; items?: SavedItem[] };

export function SaveItem({ company, productId, supplierId }: { company?: string; productId?: string; supplierId?: string }) {
  const [list, setList] = useState(""), [page, setPage] = useState(1);
  const read = useRead<Page<SavedList>>(company ? scoped(`/saved-lists?page=${page}&limit=20`, company) : null), command = useCommand();
  if (!company) return <WorkspaceLink href={`/login?returnTo=${encodeURIComponent(productId ? `/catalogue/${productId}` : `/suppliers/${supplierId}`)}`}>Sign in to save</WorkspaceLink>;
  return <div className="p2-stack"><ReadState read={read}>{read.data?.items.length ? <><SelectField label="Save to list" value={list} onChange={setList} options={read.data.items.map(item => ({ value: item.id, label: item.name }))} /><button className="button button-secondary" disabled={!list || command.busy} onClick={() => command.run(`/saved-lists/${list}/items`, "POST", productId ? { product_id: productId } : { supplier_id: supplierId }, undefined, "Item saved to list.")}>Save item</button><Pagination page={page} pages={pageCount(read.data)} onChange={value => { setPage(value); setList(""); }} /></> : <p>Create a saved list to keep this item.</p>}</ReadState><Feedback command={command} /><WorkspaceLink href={`${root(company)}/saved-lists`}>Manage saved lists</WorkspaceLink></div>;
}
export function SavedLists({ company, id }: { company: string; id?: string }) {
  const [page, setPage] = useState(1), [remove, setRemove] = useState(false), [deleted, setDeleted] = useState(false);
  const read = useRead<Page<SavedList>>(!id ? scoped(`/saved-lists?page=${page}&limit=20`, company) : null);
  const detail = useRead<SavedList>(id ? `/saved-lists/${id}` : null);
  const command = useCommand();
  const [tab, setTab] = useState("products");
  const [renaming, setRenaming] = useState(false), [name, setName] = useState("");
  if (deleted) return <Empty title="Saved list deleted" action={<WorkspaceLink href={`${root(company)}/saved-lists`}>Return to saved lists</WorkspaceLink>}>The list and its saved references were removed.</Empty>;
  if (id) return <ReadState read={detail}>{detail.data && (detail.data.buyer_id !== company ? <Empty title="This list is not in the selected business">Return to this business’s saved lists.</Empty> : <div className="p2-stack p2-saved-detail"><WorkspaceLink href={`${root(company)}/saved-lists`}>All saved lists</WorkspaceLink><Panel title={detail.data.name} description={`${detail.data.items?.length ?? 0} saved items`} action={<div className="p2-actions"><button type="button" className="button button-secondary" onClick={() => { setName(detail.data!.name); setRenaming(true); }}>Rename</button><button type="button" className="text-button" onClick={() => setRemove(true)}>Delete list</button></div>}><Feedback command={command} /><div className="p2-actions p2-saved-switcher" role="group" aria-label="Saved item type"><button type="button" className="button button-secondary" aria-pressed={tab === "products"} onClick={() => setTab("products")}>Products ({(detail.data.items ?? []).filter(item => item.product_id).length})</button><button type="button" className="button button-secondary" aria-pressed={tab === "suppliers"} onClick={() => setTab("suppliers")}>Suppliers ({(detail.data.items ?? []).filter(item => item.supplier_id).length})</button></div>
    {(detail.data.items ?? []).filter(item => tab === "products" ? item.product_id : item.supplier_id).length ? (detail.data.items ?? []).filter(item => tab === "products" ? item.product_id : item.supplier_id).map(item => <SavedReference key={item.id} company={company} listId={id} item={item} reload={detail.reload} />) : <Empty title={`No saved ${tab}`} action={<WorkspaceLink href={`${root(company)}/${tab === "products" ? "catalogue" : "suppliers"}`}>Browse {tab}</WorkspaceLink>}>Save an item from its detail page.</Empty>}
    </Panel><Confirmation open={renaming} title="Rename saved list" label="Save name" onCancel={() => setRenaming(false)} onConfirm={async () => {
      const trimmed = name.trim();
      if (!trimmed || trimmed.length > 160) throw new Error("Enter a list name between 1 and 160 characters.");
      const value = await command.run(`/saved-lists/${id}`, "PATCH", { name: trimmed }, detail.reload, "List renamed.");
      if (!value) throw new Error("List could not be renamed. Try again.");
    }}><Field label="List name" name="name" required maxLength={160} value={name} onChange={event => setName(event.target.value)} /></Confirmation>
    <Confirmation open={remove} title="Delete this saved list?" label="Delete list" onCancel={() => setRemove(false)} onConfirm={async () => {
      const result = await command.run(`/saved-lists/${id}`, "DELETE", undefined, () => setDeleted(true), "List deleted.");
      if (!result) throw new Error("The list could not be deleted. Try again.");
    }}>All saved references in this list will be removed. Products and suppliers are not deleted. <WorkspaceLink href={`${root(company)}/saved-lists`}>Return to lists</WorkspaceLink></Confirmation>
  </div>)}</ReadState>;
  return <div className="p2-stack p2-saved-lists"><Panel title="Create a saved list"><ActionForm submit="Create list" onSave={async (data, form) => {
    const result = await command.run("/saved-lists", "POST", { buyer_id: company, name: data.get("name") }, read.reload);
    if (result) form.reset(); else throw new Error("List could not be created. Review the error below.");
  }}><Field label="List name" name="name" required maxLength={160} /></ActionForm><Feedback command={{ ...command, success: "" }} /></Panel><ReadState read={read}>{read.data?.items.length ? <><div className="p2-supplier-list">{read.data.items.map(list => <Panel key={list.id} title={list.name}><WorkspaceLink href={`${root(company)}/saved-lists/${list.id}`}>Open list</WorkspaceLink></Panel>)}</div><Pagination page={page} pages={pageCount(read.data)} onChange={setPage} /></> : <Empty title="No saved lists">Create a list for a sourcing project or repeat purchase.</Empty>}</ReadState></div>;
}
function SavedReference({ company, listId, item, reload }: { company: string; listId: string; item: SavedItem; reload: () => void }) {
  const read = useRead<Product & Supplier>(item.product_id ? `/products/${item.product_id}?buyer_company_id=${encodeURIComponent(company)}` : `/suppliers/${item.supplier_id}`), command = useCommand();
  const [remove, setRemove] = useState(false);
  return <Panel title={read.data ? (item.product_id ? read.data.name : read.data.public_name) : read.loading ? "Loading saved item" : "Saved item unavailable"}>
    {read.loading ? <p role="status">Loading item details…</p> : read.data ? <WorkspaceLink href={`${root(company)}/${item.product_id ? `catalogue/${item.product_id}` : `suppliers/${item.supplier_id}`}`}>View {item.product_id ? "product" : "supplier"}</WorkspaceLink> : <p>This item cannot currently be loaded. It may no longer be published or accessible. <button className="button button-secondary" onClick={read.reload}>Retry item</button></p>}
    <button className="button button-secondary" disabled={command.busy} onClick={() => setRemove(true)}>Remove saved item</button><Feedback command={command} /><Confirmation open={remove} title="Remove this saved item?" label="Remove item" onCancel={() => setRemove(false)} onConfirm={async () => {
      const result = await command.run(`/saved-lists/${listId}/items/${item.id}`, "DELETE", undefined, reload);
      if (!result) throw new Error("Item could not be removed.");
    }}>The product or supplier will remain in the catalogue if still available.</Confirmation>
  </Panel>;
}

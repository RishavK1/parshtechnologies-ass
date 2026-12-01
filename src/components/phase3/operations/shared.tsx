"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { requestConfirmation } from "../../workspace/confirmation";
import { requestNavigation } from "../../workspace/guard";
import type { Page } from "../../workspace/api";
import { ActionForm, Empty, Notice } from "../../workspace/ui";
import { Pagination, ReadState, useCommand, useRead } from "../../phase2/orders/shared";

export async function downloadOperationsFile(path: string, filename: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  let url: string | undefined;
  try {
    const response = await fetch(`/api/browser${path}`, { signal: controller.signal, cache: "no-store", credentials: "same-origin", headers: { "x-pt-browser": "1" } });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      throw new Error(payload?.error?.message ?? "The file is unavailable. Refresh its record before retrying.");
    }
    const blob = await response.blob();
    url = URL.createObjectURL(blob);
    const link = document.createElement("a"); link.href = url; link.download = filename; link.click();
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The download timed out. Check your connection and retry the download.");
    throw error;
  } finally {
    clearTimeout(timer);
    if (url) { const objectUrl = url; setTimeout(() => URL.revokeObjectURL(objectUrl), 1000); }
  }
}

export function useQueue<T>(path: string) {
  const [page, setPage] = useState(1);
  const read = useRead<Page<T>>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&limit=20`);
  useEffect(() => { setPage(1); }, [path]);
  useEffect(() => {
    if (read.data && !read.loading && !read.error) {
      const last = Math.max(1, Math.ceil(read.data.total / read.data.limit));
      if (page > last) setPage(last);
    }
  }, [read.data, read.loading, read.error, page]);
  return { ...read, page, setPage };
}
export function QueueState<T>({ read, children }: { read: ReturnType<typeof useQueue<T>>; children: (data: Page<T>) => ReactNode }) {
  return <div className="ops-stack"><ReadState {...read} retry={read.reload} />
    {!read.loading && !read.error && read.data && (read.data.items.length
      ? <>{children(read.data)}<Pagination page={read.page} totalPages={Math.ceil(read.data.total / read.data.limit)} onChange={read.setPage} /></>
      : <Empty title="No records in this queue">Refresh to check for new records, or change the selected filter.</Empty>)}
  </div>;
}
export function Refresh({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return <button type="button" className="button button-secondary" disabled={busy} onClick={async () => { if (await requestNavigation()) onClick(); }}>Refresh records</button>;
}
/** A failed write is never replayed until a successful fresh read has replaced its context. */
export function CommandForm({ path, body, title, description, label, children, disabled, context, reload }: {
  path: string; body: (data: FormData) => unknown; title: string; description: string;
  label: string; children?: ReactNode; disabled?: boolean; context: unknown; reload: () => void;
}) {
  const command = useCommand();
  const [locked, setLocked] = useState(false);
  const running = useRef(false);
  useEffect(() => { setLocked(false); }, [context]);
  return <div className="ops-stack">
    {locked && <Notice tone="error">The action was not confirmed. Refresh records and review their current state before trying again.</Notice>}
    <ActionForm submit={label} disabled={disabled || locked} successMessage="Request recorded. Refresh records to check the current state." onSave={async data => {
      if (running.current || locked) throw new Error("Refresh records before repeating this action.");
      const payload = body(data);
      running.current = true;
      try {
        const accepted = await requestConfirmation({ title, description, confirmLabel: label, cancelLabel: "Cancel" });
        if (!accepted) throw new Error("Action cancelled. No request was sent.");
        try { await command(path, payload); reload(); }
        catch (error) { setLocked(true); throw error; }
      } finally { running.current = false; }
    }}>{children ?? <p>Correct the underlying cause before retrying.</p>}</ActionForm>
  </div>;
}

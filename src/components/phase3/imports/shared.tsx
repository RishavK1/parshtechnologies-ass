"use client";

import { useEffect, useRef, useState } from "react";
import { api, message } from "../../workspace/api";
import type { Page } from "../../workspace/api";
import { addNavigationBlock } from "../../workspace/guard";
import { Loading, Notice } from "../../workspace/ui";
import { pageCount, uncertainWrite } from "./model";

export function useImportRead<T>(path: string) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError(""); setData(null);
    api<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(error => { if (!controller.signal.aborted) setError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, loading, error, reload: () => setRevision(value => value + 1) };
}
export function ReadStatus({ read }: { read: { loading: boolean; error: string; reload: () => void } }) {
  return read.loading ? <Loading /> : read.error ? <Notice tone="error">{read.error} <button className="button button-secondary" type="button" onClick={read.reload}>Retry loading</button></Notice> : null;
}
export function ImportPagination({ result, onChange }: { result: Page<unknown>; onChange: (page: number) => void }) {
  const pages = pageCount(result);
  return <nav className="p3-import-actions" aria-label="Import result pages"><span>{result.total} results. Page {result.page} of {pages}</span>{pages > 1 && <><button className="button button-secondary" type="button" disabled={result.page <= 1} onClick={() => onChange(result.page - 1)}>Previous</button><button className="button button-secondary" type="button" disabled={result.page >= pages} onClick={() => onChange(result.page + 1)}>Next</button></>}</nav>;
}
export function useImportWrite() {
  const running = useRef(false), locked = useRef(false);
  const [busy, setBusy] = useState(false), [uncertain, setUncertain] = useState(false);
  useEffect(() => {
    const guard = (event: Event) => {
      if (running.current) addNavigationBlock(event, { message: "An import action is in progress. Wait for its result before leaving.", hard: true });
    };
    window.addEventListener("pt:before-navigate", guard);
    return () => window.removeEventListener("pt:before-navigate", guard);
  }, []);
  async function write<T>(path: string, body?: unknown) {
    if (running.current || locked.current) throw new Error("Check the recorded import state before taking another action.");
    running.current = true; setBusy(true);
    try { return await api<T>(path, { method: "POST", ...(body === undefined ? {} : { body }) }); }
    catch (error) {
      if (uncertainWrite(error)) { locked.current = true; setUncertain(true); }
      throw error;
    } finally { running.current = false; setBusy(false); }
  }
  return { write, busy, uncertain };
}
export function UncertainNotice() {
  return <Notice tone="error" title="Import result not confirmed">Do not repeat the action. Refresh the recorded status or check import history first. Writes remain disabled in this view because the original request may still complete.</Notice>;
}

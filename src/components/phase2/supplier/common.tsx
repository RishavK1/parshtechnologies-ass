"use client";

import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { api, message } from "../../workspace/api";
import { Loading, Notice } from "../../workspace/ui";

export function useSupplierRead<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null), [error, setError] = useState(""), [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setData(null); setError("");
    if (!path) return () => controller.abort();
    api<T>(path, { signal: controller.signal }).then(value => {
      if (!controller.signal.aborted) setData(value);
    }).catch(err => { if (!controller.signal.aborted) setError(message(err)); });
    return () => controller.abort();
  }, [path, revision]);
  return { data, error, reload: () => setRevision(value => value + 1) };
}
export function ReadState({ error, retry }: { error: string; retry: () => void }) {
  return error ? <div className="settings-stack"><Notice tone="error">{error}</Notice><button className="button button-secondary" type="button" onClick={retry}>Retry loading</button></div> : <Loading />;
}
export function Select({ label, children, hint, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode; hint?: string }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><select {...props} id={id} aria-describedby={hint ? `${id}-hint` : undefined}>{children}</select>{hint && <span className="field-hint" id={`${id}-hint`}>{hint}</span>}</div>;
}
export function TextArea({ label, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><textarea {...props} id={id} /></div>;
}
export function Check({ children, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { children: ReactNode }) {
  return <label className="p2-check"><input {...props} type="checkbox" /><span>{children}</span></label>;
}

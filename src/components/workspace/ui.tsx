"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, InputHTMLAttributes, ReactNode } from "react";
import { BrandMark, Icon } from "../home/icons";
import { message } from "./api";
import { addNavigationBlock } from "./guard";
import { WorkspaceLink } from "./navigation";

export function Brand() {
  return <WorkspaceLink href="/" className="brand" aria-label="PT Market home"><BrandMark /><span>PT Market<span className="brand-period">.</span></span></WorkspaceLink>;
}
export function Notice({ children, tone = "info", title }: { children: ReactNode; tone?: "info" | "error" | "success"; title?: string }) {
  return <div className={`app-notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>{title && <strong>{title}</strong>}<div>{children}</div></div>;
}
export function Field({ label, hint, error, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string }) {
  const generated = useId();
  const id = props.id ?? generated;
  return <div className="app-field"><label htmlFor={id}>{label}</label><input {...props} id={id} aria-invalid={error ? true : undefined} aria-describedby={hint || error ? id + "-description" : undefined} />{(hint || error) && <span id={id + "-description"} className={error ? "field-error" : "field-hint"}>{error ?? hint}</span>}</div>;
}
export function PasswordField({ label = "Password", name = "password", minLength = 12, autoComplete = "new-password" }: { label?: string; name?: string; minLength?: number; autoComplete?: string }) {
  const [visible, setVisible] = useState(false);
  const id = useId();
  return <div className="app-field"><label htmlFor={id}>{label}</label><div className="password-input"><input id={id} name={name} type={visible ? "text" : "password"} autoComplete={autoComplete} minLength={minLength} maxLength={128} required /><button type="button" aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} onClick={() => setVisible(!visible)}>{visible ? "Hide" : "Show"}</button></div></div>;
}
export function Status({ value }: { value: string }) {
  const kind = ["approved", "active", "generated", "completed"].includes(value) ? "positive" :
    ["suspended", "rejected", "failed", "cancelled"].includes(value) ? "negative" : "neutral";
  return <span className={`status-label status-${kind}`}>{value.replaceAll("_", " ").replace(/^./, character => character.toUpperCase())}</span>;
}
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="app-empty"><Icon name="layers" /><h3>{title}</h3>{children && <p>{children}</p>}{action && <div>{action}</div>}</div>;
}
export function Panel({ title, description, action, children, className = "" }: { title: string; description?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`app-panel ${className}`}><div className="panel-header"><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{action}</div>{children}</section>;
}
export function Table({ caption, headers, children }: { caption: string; headers: string[]; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const element = ref.current; if (!element) return;
    const observer = new ResizeObserver(() => setOverflow(element.scrollWidth > element.clientWidth));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  return <>{overflow && <p className="table-scroll-hint">Scroll horizontally to see all columns.</p>}<div ref={ref} className="table-scroll" tabIndex={overflow ? 0 : undefined} role="region" aria-label={caption}><table className="app-table"><caption className="sr-only">{caption}</caption><thead><tr>{headers.map(header => <th key={header} scope="col">{header}</th>)}</tr></thead><tbody>{children}</tbody></table></div></>;
}
export function Loading() {
  return <div className="app-loading" role="status" aria-label="Loading content"><span className="app-spinner" aria-hidden="true" /><span className="sr-only">Loading…</span></div>;
}
export function ReadFailure({ retry }: { retry?: () => void } = {}) {
  return <Empty title="This view couldn’t be loaded." action={<button type="button" className="button button-secondary" onClick={retry ?? (() => location.reload())}>Try again</button>}>Your saved information hasn’t changed. Try loading this view again.</Empty>;
}
export function Submit({ busy, children = "Save changes" }: { busy: boolean; children?: ReactNode }) {
  return <button type="submit" className="button button-primary" disabled={busy} aria-busy={busy}>{busy && <span className="app-spinner" aria-hidden="true" />}{busy ? "Working…" : children}</button>;
}
export function ActionForm({ children, onSave, submit = "Save changes", className = "", onSuccess, disabled = false, warnOnLeave = true, successMessage = "Changes saved.", changeKey }: {
  children: ReactNode; onSave: (data: FormData, form: HTMLFormElement) => Promise<void>;
  submit?: string; className?: string; onSuccess?: () => void; disabled?: boolean; warnOnLeave?: boolean; successMessage?: string; changeKey?: string;
}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [success, setSuccess] = useState("");
  const dirty = useRef(false);
  const running = useRef(false);
  const previousKey = useRef(changeKey);
  useEffect(() => {
    if (previousKey.current !== changeKey) { dirty.current = true; setSuccess(""); previousKey.current = changeKey; }
  }, [changeKey]);
  useEffect(() => {
    const navigate = (event: Event) => {
      if (running.current) addNavigationBlock(event, { message: "A save is in progress. Wait for its result before leaving this view.", hard: true });
      else if (warnOnLeave && dirty.current) addNavigationBlock(event, { message: "Your unsaved edits will be lost. Stay here to finish and save them, or discard them to continue." });
    };
    window.addEventListener("pt:before-navigate", navigate);
    return () => window.removeEventListener("pt:before-navigate", navigate);
  }, [warnOnLeave]);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (running.current || disabled) return;
    running.current = true; setBusy(true); setError(""); setSuccess("");
    const form = event.currentTarget;
    if ("confirm_password" in Object.fromEntries(new FormData(form))) {
      const data = new FormData(form);
      if (data.get("password") !== data.get("confirm_password")) { setError("The passwords do not match."); setBusy(false); running.current = false; return; }
    }
    try { await onSave(new FormData(form), form); dirty.current = false; setSuccess(successMessage); onSuccess?.(); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); running.current = false; }
  }
  return <form className={`app-form ${className}`} onSubmit={save} onChange={() => { dirty.current = true; setSuccess(""); }}>
    <fieldset disabled={busy}>{children}</fieldset>
    {error && <Notice tone="error">{error}</Notice>}
    {success && <span className="form-success" role="status"><Icon name="check" />{success}</span>}
    <div className="form-actions"><button type="submit" className="button button-primary" disabled={busy || disabled} aria-busy={busy}>{busy ? "Working…" : submit}</button></div>
  </form>;
}
export function Confirmation({ open, title, children, onCancel, onConfirm, label = "Confirm" }: {
  open: boolean; title: string; children: ReactNode; onCancel: () => void; onConfirm: () => Promise<void>; label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setError(""); ref.current?.showModal(); } else ref.current?.close(); }, [open]);
  return <dialog ref={ref} className="app-dialog" aria-labelledby={id} onCancel={event => { if (busy) event.preventDefault(); }} onClose={onCancel}>
    <h2 id={id}>{title}</h2><div className="dialog-explanation">{children}</div>{error && <Notice tone="error">{error}</Notice>}
    <div className="form-actions"><button type="button" className="button button-secondary" disabled={busy} onClick={onCancel}>Cancel</button><button className="button button-primary" type="button" disabled={busy} onClick={async () => {
      setBusy(true); setError(""); try { await onConfirm(); onCancel(); } catch (err) { setError(message(err)); } finally { setBusy(false); }
    }}>{busy ? "Working…" : label}</button></div>
  </dialog>;
}

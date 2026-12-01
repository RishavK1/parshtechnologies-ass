"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";

export type ConfirmationOptions = { title: string; description: string; confirmLabel?: string; cancelLabel?: string; informational?: boolean };
type Request = ConfirmationOptions & { resolve: (accepted: boolean) => void };
const eventName = "pt:confirmation";

/** App-owned confirmation only. Missing/unmounted UI fails closed. */
export function requestConfirmation(options: ConfirmationOptions): Promise<boolean> {
  return new Promise(resolve => {
    const event = new CustomEvent<Request>(eventName, { cancelable: true, detail: { ...options, resolve } });
    window.dispatchEvent(event);
    if (!event.defaultPrevented) resolve(false);
  });
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [request, setRequest] = useState<Request | null>(null);
  const active = useRef<Request | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const titleId = useId(), descriptionId = useId();
  useEffect(() => {
    const handle = (event: Event) => {
      event.preventDefault();
      const next = (event as CustomEvent<Request>).detail;
      // Do not queue several navigation intents from repeated clicks.
      if (active.current) { next.resolve(false); return; }
      trigger.current = document.activeElement as HTMLElement | null;
      active.current = next; setRequest(next);
    };
    window.addEventListener(eventName, handle);
    return () => { window.removeEventListener(eventName, handle); active.current?.resolve(false); active.current = null; };
  }, []);
  useEffect(() => { if (request && !dialog.current?.open) dialog.current?.showModal(); }, [request]);
  function finish(accepted: boolean) {
    const previous = active.current;
    if (!previous) return;
    active.current = null; dialog.current?.close(); setRequest(null);
    if (trigger.current?.isConnected) trigger.current.focus();
    previous.resolve(accepted);
  }
  return <>{children}<dialog ref={dialog} className="app-dialog" aria-labelledby={titleId} aria-describedby={descriptionId} onCancel={event => { event.preventDefault(); finish(false); }} onClose={() => finish(false)}>
    <h2 id={titleId}>{request?.title}</h2><p className="dialog-explanation" id={descriptionId}>{request?.description}</p>
    <div className="form-actions">{!request?.informational && <button type="button" className="button button-secondary" autoFocus onClick={() => finish(false)}>{request?.cancelLabel ?? "Keep editing"}</button>}<button type="button" className="button button-primary" autoFocus={request?.informational} onClick={() => finish(!request?.informational)}>{request?.confirmLabel ?? "Discard changes"}</button></div>
  </dialog></>;
}

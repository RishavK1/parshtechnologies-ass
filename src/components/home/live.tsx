"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { api, AUTH_INVALID_EVENT, message, RequestError } from "../workspace/api.ts";
import type { Profile } from "../workspace/api.ts";

type SessionProfile = {
  profile: Profile | null;
  state: "loading" | "guest" | "authenticated" | "error";
  error: string;
};
const SessionProfileContext = createContext<(SessionProfile & { refresh: (background?: boolean) => Promise<Profile | null> }) | null>(null);

// Mount once at the root. Identity comes only from the HttpOnly browser gateway.
export function SessionProfileProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionProfile>({ profile: null, state: "loading", error: "" });
  const current = useRef<AbortController | null>(null);
  const pending = useRef<Promise<Profile | null> | null>(null);
  const refresh = useCallback((background = false): Promise<Profile | null> => {
    if (pending.current && background) return pending.current;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    // Hide the previous account immediately while validating the current cookies.
    if (!background) setSession({ profile: null, state: "loading", error: "" });
    const work = (async () => { try {
      const profile = await api<Profile>("/me", { signal: controller.signal });
      if (controller.signal.aborted) return null;
      setSession({ profile, state: "authenticated", error: "" });
      return profile;
    } catch (error) {
      if (!controller.signal.aborted) setSession(previous => error instanceof RequestError && error.status === 401
        ? { profile: null, state: "guest", error: "" }
        : background && previous.profile
          ? { ...previous, error: "Your session could not be checked. Try again before continuing." }
          : { profile: null, state: "error", error: "Your session could not be checked. Try again before continuing." });
      return null;
    } finally { if (current.current === controller) pending.current = null; } })();
    pending.current = work;
    return work;
  }, []);
  useEffect(() => {
    void refresh();
    const revalidate = () => { if (document.visibilityState === "visible") void refresh(true); };
    const invalidate = () => {
      current.current?.abort(); pending.current = null;
      setSession({ profile: null, state: "guest", error: "" });
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void refresh(); };
    window.addEventListener("focus", revalidate);
    window.addEventListener(AUTH_INVALID_EVENT, invalidate);
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", revalidate);
    const timer = setInterval(revalidate, 60_000);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("pt-market-auth") : null;
    if (channel) channel.onmessage = event => {
      if (event.data === "signed-out") invalidate();
      else void refresh();
    };
    return () => {
      current.current?.abort(); pending.current = null; clearInterval(timer); channel?.close();
      window.removeEventListener("focus", revalidate);
      window.removeEventListener(AUTH_INVALID_EVENT, invalidate);
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [refresh]);
  return <SessionProfileContext.Provider value={{ ...session, refresh }}>{children}</SessionProfileContext.Provider>;
}
export function useSessionProfile() {
  const session = useContext(SessionProfileContext);
  if (!session) throw new Error("SessionProfileProvider must wrap session consumers.");
  return session;
}

// Keep the session and the browser gateway's RLS scope. Never retry as anonymous.
// Keyed state also hides previous data immediately, before effect cleanup runs.
export function useHomeRead<T>(path: string | null) {
  const session = useContext(SessionProfileContext);
  const ready = !session || session.state === "guest" || session.state === "authenticated";
  const scope = session ? `${session.state}:${session.profile?.id ?? ""}` : "unscoped";
  const [revision, setRevision] = useState(0);
  const key = `${scope}:${revision}:${path}`;
  const [state, setState] = useState<{ key: string; data?: T; error?: string }>({ key: "" });
  useEffect(() => {
    const controller = new AbortController();
    if (path && ready) api<T>(path, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ key, data });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ key, error: message(error) });
    });
    return () => controller.abort();
  }, [path, key, ready]);
  const current = state.key === key ? state : undefined;
  return { data: ready ? current?.data : undefined, error: session?.state === "error" ? session.error : current?.error,
    loading: !!path && session?.state !== "error" && !current,
    reload: () => { if (session?.state === "error") void session.refresh(); else setRevision(value => value + 1); } };
}
export function HomeReadStatus({ read, empty }: {
  read: { loading: boolean; error?: string; reload: () => void }; empty?: string;
}) {
  if (read.loading) return <p className="detail-note" role="status">Loading current catalogue…</p>;
  if (read.error) return <p className="detail-note" role="status">Current data unavailable. {read.error}{" "}
    <button className="text-button" type="button" onClick={read.reload}>Try again</button>{" "}
    <a className="text-button" href="/workspaces">Use your buyer workspace</a>
  </p>;
  return empty ? <p className="detail-note" role="status">{empty}</p> : null;
}
